//! Zdrowie połączenia: utrata, powrót i wykrywanie martwego łącza.

use std::sync::Mutex;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator, TranslateEvent};
use tungstenite::Message;
use tungstenite::protocol::CloseFrame;

use crate::support::*;

#[test]
fn network_loss_gives_unavailable_then_connected_when_the_service_is_back() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            // Zerwanie zaraz po setupie: sesja nie zdążyła dowieść życia.
            let _ = ws.close(Some(CloseFrame {
                code: 1011.into(),
                reason: "przeciążenie".into(),
            }));
            let _ = next_json(&mut ws);
            return;
        }
        let _ = ws.send(output_text_message("znowu działa"));
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    // Przerwa zgłaszana po `connect_timeout`, a ponowienie po nim: Unavailable przed Connected.
    config.knobs.connect_timeout = Duration::from_secs(2);
    config.knobs.retry_min = Duration::from_secs(3);
    config.knobs.retry_max = Duration::from_secs(3);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(collect_until(&mut translator, &mut events, |events| {
        events.contains(&TranslateEvent::Connected)
    }));
    assert_eq!(unavailable_count(&events), 1);
    let unavailable = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::Unavailable(_)))
        .expect("najpierw Unavailable");
    let connected = events
        .iter()
        .position(|event| *event == TranslateEvent::Connected)
        .expect("potem Connected");
    assert!(unavailable < connected);
}

/// Po przerwie dłuższej niż `pong_timeout` nowa sesja nie jest zrywana od razu:
/// zegar Ponga liczy się od nowego połączenia (`session_ready`), nie od poprzedniego.
#[test]
fn new_session_after_a_long_outage_is_not_dropped_at_once() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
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
        // Każda nowa sesja żyje: odpowiadamy na Pingi.
        loop {
            match ws.read() {
                Ok(Message::Ping(payload)) => {
                    let _ = ws.send(Message::Pong(payload));
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(100);
    // Zapas na zacięcie obciążonej maszyny CI: 200 ms bywało za mało na macOS.
    config.knobs.pong_timeout = Duration::from_secs(1);
    // Ponowienie późniejsze niż `pong_timeout`: stary zegar Ponga już by wygasł.
    config.knobs.retry_min = Duration::from_millis(1500);
    config.knobs.retry_max = Duration::from_millis(1500);
    let _translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    conn_rx.recv_timeout(WAIT).expect("druga sesja");
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!(
        conn_rx.try_iter().count(),
        0,
        "nowa sesja zerwana zaraz po połączeniu"
    );
}

/// Pong to dowód życia sesji: cicha sala (bez audio i tekstu modelu) dostaje `Connected`
/// po przerwie, gdy serwer odpowiada na Ping.
#[test]
fn a_pong_proves_a_silent_session_so_the_room_gets_connected() {
    let addr = serve(move |index, stream| {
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
        loop {
            match ws.read() {
                Ok(Message::Ping(payload)) => {
                    let _ = ws.send(Message::Pong(payload));
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.pong_timeout = Duration::from_secs(2);
    config.knobs.connect_timeout = Duration::from_secs(1);
    // Ponowienie po terminie: `Unavailable` pada, zanim nowa sesja dowiedzie życia Pongiem.
    config.knobs.retry_min = Duration::from_millis(1200);
    config.knobs.retry_max = Duration::from_millis(1200);
    let mut translator = GeminiLiveTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            events.contains(&TranslateEvent::Connected)
        }),
        "cicha sala bez Connected po Pongu: {:?}",
        kinds(&events)
    );
}

/// Serwer nie czyta po pierwszej porcji: brak Ponga po `pong_timeout` to zerwanie,
/// a niepotwierdzona porcja jest policzona.
#[test]
fn silent_connection_is_detected_by_missing_pong_and_unconfirmed_audio_is_counted() {
    let (heard_tx, heard_rx) = mpsc::channel::<()>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release = Mutex::new(release_rx);
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            while let Some(message) = next_json(&mut ws) {
                if input_samples(&message).is_some() {
                    let _ = heard_tx.send(());
                    break;
                }
            }
            // Nie czytamy dalej: Pingi zostają bez Pongów.
            let _ = release.lock().expect("bramka").recv();
            return;
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.pong_timeout = Duration::from_millis(300);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    translator.push(&ramp(0, 1600));
    heard_rx
        .recv_timeout(WAIT)
        .expect("pierwsza porcja dotarła");
    conn_rx
        .recv_timeout(WAIT)
        .expect("klient wykrywa brak Ponga i łączy się znowu");
    assert!(
        until(|| translator.dropped_input_ms() >= 100),
        "niepotwierdzona porcja niepoliczona: {} ms",
        translator.dropped_input_ms()
    );
    let _ = release_tx.send(());
}

/// Usługa przyjmuje połączenie i milknie: zegar przerwy ma biec przez kolejne sesje.
#[test]
fn a_service_that_never_answers_a_ping_is_reported_unavailable() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        std::thread::sleep(WAIT);
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(300);
    config.knobs.pong_timeout = Duration::from_millis(400);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    assert!(
        until(|| translator
            .poll()
            .iter()
            .any(|event| matches!(event, TranslateEvent::Unavailable(_)))),
        "brak ostrzeżenia o milczącej usłudze"
    );
}

/// Pong w drenażu potwierdza porcje starej sesji: nie są liczone jako odrzucone.
#[test]
fn a_pong_in_the_draining_session_confirms_its_portions() {
    let (heard_tx, heard_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index > 0 {
            let _ = ws.send(output_text_message("B"));
            while next_json(&mut ws).is_some() {}
            return;
        }
        loop {
            match ws.read() {
                Ok(Message::Text(text)) => {
                    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                        continue;
                    };
                    if input_samples(&value).is_some() {
                        let _ = heard_tx.send(());
                        let _ = ws.send(go_away_message());
                    }
                }
                Ok(Message::Ping(payload)) => {
                    let _ = ws.send(Message::Pong(payload));
                }
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_secs(1);
    config.knobs.ping_every = Duration::from_secs(60);
    let mut translator = GeminiLiveTranslator::with_config(config);
    translator.push(&ramp(0, 1600));
    heard_rx
        .recv_timeout(WAIT)
        .expect("stara sesja dostała porcję");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| events.iter().any(
            |event| matches!(event, TranslateEvent::OutputText(text) if text == "B")
        )),
        "tekst nowej sesji nie wyszedł po drenażu: {events:?}"
    );
    assert_eq!(
        translator.dropped_input_ms(),
        0,
        "potwierdzona porcja policzona jako odrzucona"
    );
}

/// Zablokowany zapis: porcja wraca na przód kolejki i trafia do następnej sesji,
/// a licznik odrzuconego wejścia obejmuje tylko niepotwierdzone porcje przed nią.
///
/// Serwer pierwszej sesji trzyma gniazdo otwarte i nie czyta, dopóki nie ruszy druga
/// sesja, więc pierwsza może skończyć się tylko przez `write_timeout`; żaden stały
/// czas nie decyduje o wyniku. Audio (2500 porcji) to ponad 4× zmierzonego zapasu
/// gniazd (623 porcje na Linux, 47 na Windows), więc zapis musi się zablokować.
#[test]
fn blocked_write_restores_the_portion_and_it_reaches_the_next_session() {
    let (samples_tx, samples_rx) = mpsc::channel::<Vec<i16>>();
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release = Mutex::new(release_rx);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = conn_tx.send(index);
        if index == 0 {
            // Nie czytamy i nie zamykamy: bufor gniazda się zapełnia, a zapis kończy
            // tylko `write_timeout`. Zwolnienie dopiero po starcie drugiej sesji.
            let _ = release.lock().expect("bramka").recv();
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = input_samples(&message) {
                let _ = samples_tx.send(samples);
            }
        }
    });
    let mut config = local_config(addr);
    // 250 s audio mieści się w limicie bufora i odtwarzania (600 s).
    config.knobs.buffer_limit = Duration::from_secs(600);
    // Bez przycinania kolejki przy nowej sesji: zapisana porcja musi dojść w całości.
    config.knobs.replay_limit = Duration::from_secs(600);
    config.knobs.write_timeout = Duration::from_millis(500);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    let total = 1600 * 2500;
    translator.push(&ramp(0, total));
    conn_rx
        .recv_timeout(WAIT)
        .expect("druga sesja rusza dopiero po write_timeout pierwszej");
    let _ = release_tx.send(());
    let mut received = Vec::new();
    // Odbioru 2500 porcji w debugu nie da się zmieścić w WAIT na maszynie pod obciążeniem.
    let deadline = Instant::now() + WAIT * 10;
    while Instant::now() < deadline {
        if let Ok(samples) = samples_rx.recv_timeout(Duration::from_millis(20)) {
            received.extend(samples);
            continue;
        }
        let dropped = translator.dropped_input_ms() as usize * 16;
        if !received.is_empty() && received.len() + dropped >= total {
            break;
        }
    }
    assert!(
        !received.is_empty(),
        "druga sesja nic nie dostała: odebrano {}, policzono {} ms, próby {}",
        received.len(),
        translator.dropped_input_ms(),
        translator.connect_attempts()
    );
    assert!(
        translator.dropped_input_ms() > 0,
        "zapis się nie zablokował: nic nie policzono jako odrzucone, odebrano {}",
        received.len()
    );
    let dropped = translator.dropped_input_ms() as usize * 16;
    assert!(
        received.len() + dropped >= total,
        "audio zginęło: odebrano {} policzono {} z {total}",
        received.len(),
        dropped
    );
    assert_eq!(
        received,
        expected(total - received.len(), received.len()),
        "zapisana porcja i kolejka trafiają w całości do nowej sesji"
    );
}

/// Zablokowany zapis przy `stop()` kończy się w ciągu sekundy, a serwer widzi zamknięcie.
#[test]
fn stop_during_a_blocked_write_returns_within_a_second() {
    let (setup_tx, setup_rx) = mpsc::channel::<()>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release = Mutex::new(release_rx);
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = setup_tx.send(());
        let _ = release.lock().expect("bramka").recv();
        loop {
            match ws.read() {
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        let _ = closed_tx.send(());
    });
    let mut config = local_config(addr);
    config.knobs.buffer_limit = Duration::from_secs(600);
    let mut translator = GeminiLiveTranslator::with_config(config);
    setup_rx.recv_timeout(WAIT).expect("sesja otwarta");
    translator.push(&ramp(0, 16_000 * 300));
    std::thread::sleep(Duration::from_millis(500));
    let started = Instant::now();
    translator.stop();
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        started.elapsed()
    );
    let _ = release_tx.send(());
    closed_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("wątek roboczy zniknął i zamknął gniazdo");
}

/// Nieudany zapis porcji ciszy keep-alive nie wraca do kolejki jako mowa: bez żadnego
/// pushu licznik odrzuconego wejścia zostaje zerowy.
#[test]
fn failed_send_of_keep_alive_silence_counts_no_lost_speech() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release = Mutex::new(release_rx);
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            // Nie czytamy: bufor gniazda się zapełnia i zapis kończy `write_timeout`.
            let _ = release.lock().expect("bramka").recv();
            return;
        }
        // Jedna porcja i zerwanie: porcja bez Ponga zostałaby policzona jako utracona.
        let _ = next_json(&mut ws);
        let _ = ws.close(Some(CloseFrame {
            code: 1011.into(),
            reason: "przeciążenie".into(),
        }));
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    // Każde wywołanie wysyła porcję ciszy, więc bufor gniazda zapełnia się szybko.
    config.knobs.keep_alive_after = Duration::ZERO;
    config.knobs.write_timeout = Duration::from_millis(200);
    config.knobs.pong_timeout = Duration::from_secs(60);
    config.knobs.ping_every = Duration::from_secs(60);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(50);
    let translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    conn_rx.recv_timeout(WAIT).expect("druga sesja");
    // Trzecia sesja: zerwanie drugiej zostało już policzone.
    conn_rx.recv_timeout(WAIT).expect("trzecia sesja");
    let _ = release_tx.send(());
    assert_eq!(
        translator.dropped_input_ms(),
        0,
        "cisza keep-alive policzona jako utracona mowa"
    );
}

/// Pong w żywej sesji potwierdza porcje: zerwanie po nim nic nie liczy jako utracone.
#[test]
fn live_pong_confirms_portions_so_a_later_drop_counts_nothing() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut saw_portion = false;
            loop {
                match ws.read() {
                    Ok(Message::Text(text)) => {
                        let value: serde_json::Value =
                            serde_json::from_str(&text).unwrap_or_default();
                        saw_portion |= input_samples(&value).is_some();
                    }
                    Ok(Message::Ping(payload)) if saw_portion => {
                        let _ = ws.send(Message::Pong(payload));
                        let _ = ws.close(Some(CloseFrame {
                            code: 1011.into(),
                            reason: "przeciążenie".into(),
                        }));
                        break;
                    }
                    Ok(Message::Close(_)) | Err(_) => break,
                    Ok(_) => {}
                }
            }
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    translator.push(&ramp(0, 1600));
    conn_rx
        .recv_timeout(WAIT)
        .expect("klient wraca po zerwaniu");
    assert_eq!(
        translator.dropped_input_ms(),
        0,
        "porcja potwierdzona Pongiem policzona jako utracona"
    );
}

/// Cisza keep-alive nie jest mową: zerwanie bez żadnego pushu nie liczy utraconego wejścia.
#[test]
fn keep_alive_silence_is_not_counted_as_lost_speech() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            while let Some(message) = next_json(&mut ws) {
                if input_samples(&message).is_some() {
                    let _ = ws.close(Some(CloseFrame {
                        code: 1011.into(),
                        reason: "przeciążenie".into(),
                    }));
                    let _ = next_json(&mut ws);
                    return;
                }
            }
            return;
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.keep_alive_after = Duration::from_millis(20);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(100);
    let translator = GeminiLiveTranslator::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    conn_rx
        .recv_timeout(WAIT)
        .expect("klient wraca po zerwaniu");
    assert_eq!(
        translator.dropped_input_ms(),
        0,
        "cisza keep-alive policzona jako utracona mowa"
    );
}

/// Limit wysyłek na przebieg: przy zaległości klient dalej czyta serwer, więc `goAway`
/// dociera przed wysłaniem całego backlogu i nowa sesja dostaje resztę kolejki.
#[test]
fn send_cap_per_pass_keeps_reading_server_messages_under_a_backlog() {
    let (new_tx, new_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut portions = 0;
            while let Some(message) = next_json(&mut ws) {
                if input_samples(&message).is_some() {
                    portions += 1;
                    if portions == 1 {
                        let _ = ws.send(go_away_message());
                    }
                    // Wolny odbiór: bez limitu wysyłek jeden przebieg trwałby cały backlog.
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
        } else {
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = input_samples(&message) {
                    let _ = new_tx.send(samples);
                }
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.pong_timeout = Duration::from_secs(60);
    // Cały backlog (250 s) zostaje w kolejce: bez tego bufor (30 s) i odtwarzanie (3 s)
    // wycinają większość i przebieg może wysłać wszystko przed `goAway`.
    config.knobs.buffer_limit = Duration::from_secs(600);
    config.knobs.replay_limit = Duration::from_secs(600);
    config.knobs.retry_min = Duration::from_millis(100);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = GeminiLiveTranslator::with_config(config);
    // Backlog musi przewyższyć bufor gniazda, inaczej wszystko wyjdzie w jednym przebiegu.
    translator.push(&ramp(0, 1600 * 2500));
    let samples = new_rx
        .recv_timeout(WAIT * 2)
        .expect("nowa sesja nie dostała zaległego audio");
    assert!(!samples.is_empty());
}
