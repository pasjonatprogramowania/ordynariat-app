//! Zatrzymanie klienta: szybkie i z zamknięciem gniazda.

use std::sync::mpsc;
use std::time::{Duration, Instant};

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator};

use crate::support::*;

#[test]
fn stop_returns_within_a_second_and_closes_the_socket_while_connecting() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    accepted_rx
        .recv_timeout(WAIT)
        .expect("połączenie z wiszącym serwerem");
    let pushed = Instant::now();
    translator.push(&ramp(0, 16_000));
    assert!(
        pushed.elapsed() < Duration::from_millis(100),
        "push nie blokuje"
    );
    let started = Instant::now();
    translator.stop();
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        started.elapsed()
    );
    closed_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("serwer widzi zamknięcie gniazda");
    let _ = translator.poll();
}

#[test]
fn dropping_the_client_with_a_hanging_server_is_quick() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let translator = GeminiLiveTranslator::with_config(local_config(addr));
    accepted_rx.recv_timeout(WAIT).expect("połączenie");
    let started = Instant::now();
    drop(translator);
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "drop trwał {:?}",
        started.elapsed()
    );
    closed_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("serwer widzi zamknięcie gniazda");
}
