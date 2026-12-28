//! Testy klienta Gemini Live (ADR-0123, #671) na lokalnym serwerze WebSocket na 127.0.0.1.
//!
//! Bez sieci. Czekanie na zdarzenia ma termin (`poll` w pętli), a serwer testowy raportuje
//! przez kanały; nic nie dowodzi się snem. Każdy test ma własny serwer.

use std::io::Read;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use broadcaster::gemini_live::{GeminiLiveConfig, GeminiLiveStt, StreamingStt, TranscriptEvent};
use broadcaster::google_adapters::base64_decode;
use broadcaster::pipeline::EngineError;
use serde_json::{Value, json};
use tungstenite::handshake::server::{Request, Response};
use tungstenite::http;
use tungstenite::protocol::CloseFrame;
use tungstenite::protocol::frame::coding::CloseCode;
use tungstenite::{Message, WebSocket, accept_hdr};

/// Klucz testowy; nie może pojawić się w żadnym zdarzeniu, błędzie ani `Debug`.
const KEY: &str = "KLUCZ-TESTOWY-671";
/// Ścieżka jak w produkcji; lokalne są tylko host i port.
const PATH: &str = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
/// Górny limit czekania na pojedyncze zdarzenie.
const WAIT: Duration = Duration::from_secs(3);

/// Co serwer zobaczył w żądaniu połączenia.
#[derive(Debug)]
struct Seen {
    uri: String,
    key_header: Option<String>,
}

/// Co serwer usłyszał od klienta w teście przełączania sesji.
enum Heard {
    Audio(Vec<i16>),
    StreamEnd,
}

/// Uruchamia serwer na 127.0.0.1 (port dowolny); każde połączenie obsługuje `script(numer, gniazdo)`.
fn serve<F>(script: F) -> SocketAddr
where
    F: Fn(usize, TcpStream) + Send + Sync + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
    let addr = listener.local_addr().expect("adres lokalny");
    let script = Arc::new(script);
    thread::spawn(move || {
        for (index, stream) in listener.incoming().enumerate() {
            let Ok(stream) = stream else { continue };
            let script = Arc::clone(&script);
            thread::spawn(move || script(index, stream));
        }
    });
    addr
}

/// Odbiera handshake WebSocket i zapisuje, co klient wysłał; `status` odrzuca go odpowiedzią HTTP.
fn accept_ws(
    stream: TcpStream,
    status: Option<u16>,
    seen: Sender<Seen>,
) -> Option<WebSocket<TcpStream>> {
    accept_ws_with_body(stream, status, "odrzucone", seen)
}

/// Jak `accept_ws`, ale odrzucenie ma podane ciało (np. tekst o limicie).
fn accept_ws_with_body(
    stream: TcpStream,
    status: Option<u16>,
    body: &'static str,
    seen: Sender<Seen>,
) -> Option<WebSocket<TcpStream>> {
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .ok()?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .ok()?;
    let callback = move |request: &Request, response: Response| {
        let key_header = request
            .headers()
            .get("x-goog-api-key")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let _ = seen.send(Seen {
            uri: request.uri().to_string(),
            key_header,
        });
        match status {
            None => Ok(response),
            Some(code) => Err(http::Response::builder()
                .status(code)
                .body(Some(body.to_owned()))
                .expect("odpowiedź HTTP")),
        }
    };
    accept_hdr(stream, callback).ok()
}

/// Kanał bez czytelnika: wysyłki są cicho pomijane.
fn discard<T>() -> Sender<T> {
    mpsc::channel().0
}

/// Komunikat serwera `setupComplete`.
fn setup_complete() -> Message {
    Message::text(json!({"setupComplete": {}}).to_string())
}

/// Komunikat serwera z JSON.
fn server_json(value: Value) -> Message {
    Message::text(value.to_string())
}

/// Komunikat serwera z tekstem końcowym.
fn final_message(text: &str) -> Message {
    server_json(json!({"serverContent": {"inputTranscription": {"text": text}}}))
}

/// Komunikat serwera z tekstem cząstkowym.
fn interim_message(text: &str) -> Message {
    server_json(json!({"serverContent": {"interimInputTranscription": {"text": text}}}))
}

/// Następna wiadomość JSON klienta; `None` po zamknięciu połączenia.
fn next_json(ws: &mut WebSocket<TcpStream>) -> Option<Value> {
    loop {
        match ws.read() {
            Ok(Message::Text(text)) => return serde_json::from_str(&text).ok(),
            Ok(Message::Binary(bytes)) => return serde_json::from_slice(&bytes).ok(),
            Ok(Message::Close(_)) | Err(_) => return None,
            Ok(_) => {}
        }
    }
}

/// Próbki PCM16 z wiadomości audio klienta; `None` dla innych wiadomości.
fn audio_samples(message: &Value) -> Option<Vec<i16>> {
    let audio = message.pointer("/realtimeInput/audio")?;
    assert_eq!(audio["mimeType"], "audio/pcm;rate=16000");
    let bytes = base64_decode(audio["data"].as_str()?).expect("base64 audio");
    let (pairs, rest) = bytes.as_chunks::<2>();
    assert!(rest.is_empty(), "nieparzysta liczba bajtów PCM16");
    Some(pairs.iter().map(|pair| i16::from_le_bytes(*pair)).collect())
}

/// Czy wiadomość klienta to `audioStreamEnd`.
fn is_stream_end(message: &Value) -> bool {
    message
        .pointer("/realtimeInput/audioStreamEnd")
        .and_then(Value::as_bool)
        == Some(true)
}

/// Wartość PCM16 próbki `index`: unikalna w zakresie testów, więc zła kolejność jest widoczna.
fn value_at(index: usize) -> i16 {
    (((index * 37) % 64_001) as i32 - 32_000) as i16
}

/// Próbki `f32` od numeru `start` (długość `len`); po kwantyzacji wracają jako `value_at`.
fn ramp(start: usize, len: usize) -> Vec<f32> {
    (start..start + len)
        .map(|index| f32::from(value_at(index)) / 32_767.0)
        .collect()
}

/// Oczekiwane próbki PCM16 dla `ramp(start, len)`.
fn expected(start: usize, len: usize) -> Vec<i16> {
    (start..start + len).map(value_at).collect()
}

/// Konfiguracja testowa: lokalny adres, ścieżka produkcyjna, cisza dopiero po 60 s.
fn local_config(addr: SocketAddr) -> GeminiLiveConfig {
    let mut config = GeminiLiveConfig::new(KEY.to_owned(), "pl");
    config.knobs.endpoint = format!("ws://127.0.0.1:{}{PATH}", addr.port());
    config.knobs.keep_alive_after = Duration::from_secs(60);
    config.knobs.reply_time = Duration::from_millis(300);
    config
}

/// Zbiera zdarzenia, aż `done` uzna listę za kompletną albo minie termin.
fn collect_until(
    stt: &mut GeminiLiveStt,
    events: &mut Vec<TranscriptEvent>,
    done: impl Fn(&[TranscriptEvent]) -> bool,
) -> bool {
    let deadline = Instant::now() + WAIT;
    loop {
        events.extend(stt.poll());
        if done(events) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(2));
    }
}

/// Teksty finałów w kolejności emisji.
fn finals(events: &[TranscriptEvent]) -> Vec<String> {
    events
        .iter()
        .filter_map(|event| match event {
            TranscriptEvent::Final(text) => Some(text.clone()),
            _ => None,
        })
        .collect()
}

/// Liczba zdarzeń `Unavailable`.
fn unavailable_count(events: &[TranscriptEvent]) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, TranscriptEvent::Unavailable(_)))
        .count()
}

/// Serwer, który nie odpowiada na handshake: czeka, aż klient zamknie gniazdo.
fn hang_until_closed(mut stream: TcpStream, closed: Sender<()>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let mut buffer = [0u8; 4096];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
    }
    let _ = closed.send(());
}

/// Zbiera próbki audio starej sesji, aż zbierze `total`.
fn wait_audio(rx: &mpsc::Receiver<Heard>, total: usize) -> Vec<i16> {
    let mut samples = Vec::new();
    while samples.len() < total {
        match rx.recv_timeout(WAIT).expect("stara sesja dostaje audio") {
            Heard::Audio(portion) => samples.extend(portion),
            Heard::StreamEnd => panic!("przedwczesny audioStreamEnd"),
        }
    }
    samples
}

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
    let _stt = GeminiLiveStt::with_config(local_config(addr));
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
            "model": "models/gemini-transcribe-live-1",
            "generationConfig": {"responseModalities": ["TEXT"]},
            "inputAudioTranscription": {"languageCodes": ["pl-PL", "it-IT"]}
        }})
    );
}

#[test]
fn setup_handles_italian_without_duplicates_spanish_and_unknown_language() {
    for (lang, expected) in [
        ("it", json!(["it-IT"])),
        ("es", json!(["es-419", "it-IT"])),
        ("xx", json!([])),
    ] {
        let (setup_tx, setup_rx) = mpsc::channel();
        let addr = serve(move |_, stream| {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            if let Some(msg) = next_json(&mut ws) {
                let _ = setup_tx.send(msg);
            }
            let _ = ws.send(setup_complete());
            let _ = next_json(&mut ws);
        });
        let mut config = GeminiLiveConfig::new(KEY.to_owned(), lang);
        config.knobs = local_config(addr).knobs;
        let _stt = GeminiLiveStt::with_config(config);
        let setup: Value = setup_rx.recv_timeout(WAIT).expect("setup");
        assert_eq!(
            setup["setup"]["inputAudioTranscription"]["languageCodes"], expected,
            "język {lang}"
        );
    }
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
            if let Some(samples) = audio_samples(&message) {
                let _ = portions_tx.send(samples);
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    // Pięć pushów o nieregularnych rozmiarach: 5500 próbek = 3 porcje i 700 w reszcie.
    let mut offset = 0;
    for size in [1, 999, 2000, 1500, 1000] {
        stt.push(&ramp(offset, size));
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
    stt.push(&ramp(5500, 900));
    let portion = portions_rx.recv_timeout(WAIT).expect("czwarta porcja");
    assert_eq!(portion, expected(4800, 1600));
}

#[test]
fn interim_and_final_transcripts_arrive_in_order_and_empty_finals_are_ignored() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        for message in [
            json!({"serverContent": {"interimInputTranscription": {"text": "Bó"}}}),
            json!({"serverContent": {"interimInputTranscription": {"text": "Bóg"}}}),
            json!({"serverContent": {"inputTranscription": {"text": ""}}}),
            json!({"serverContent": {"inputTranscription": {"text": "Bóg jest z nami."}},
                   "usageMetadata": {"totalTokenCount": 7}}),
        ] {
            let _ = ws.send(server_json(message));
        }
        let _ = next_json(&mut ws);
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        !finals(events).is_empty()
    }));
    assert_eq!(
        events,
        vec![
            TranscriptEvent::Interim("Bó".into()),
            TranscriptEvent::Interim("Bóg".into()),
            TranscriptEvent::Final("Bóg jest z nami.".into()),
        ]
    );
}

#[test]
fn transcripts_in_binary_frames_are_read_like_text() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let interim = json!({"serverContent": {"interimInputTranscription": {"text": "Dzień"}}});
        let final_text = json!({"serverContent": {"inputTranscription": {"text": "Dzień dobry."}}});
        let _ = ws.send(Message::binary(interim.to_string().into_bytes()));
        let _ = ws.send(Message::binary(final_text.to_string().into_bytes()));
        let _ = next_json(&mut ws);
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        !finals(events).is_empty()
    }));
    assert_eq!(
        events,
        vec![
            TranscriptEvent::Interim("Dzień".into()),
            TranscriptEvent::Final("Dzień dobry.".into()),
        ]
    );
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
                    let report = audio_samples(&value)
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
    let _stt = GeminiLiveStt::with_config(config);
    for _ in 0..2 {
        let silence = heard_rx
            .recv_timeout(WAIT)
            .expect("porcja ciszy")
            .expect("tylko audio, bez pingów i innych ramek");
        assert_eq!(silence, vec![0; 1600]);
    }
}

/// Jak przełączyć sesję: po limicie czasu albo na `goAway` od serwera.
#[derive(Clone, Copy)]
enum Switch {
    ByLimit,
    ByGoAway,
}

/// Przełączenie sesji z bramką na drugim handshake:
/// - audio wypchnięte w czasie łączenia nowej sesji musi dojść do starej,
/// - finał nowej sesji (i jej interim) czeka na finał starej, więc kolejność to A, B.
fn switch_session_keeps_audio_flowing_and_orders_finals(switch: Switch) {
    let (old_tx, old_rx) = mpsc::channel::<Heard>();
    let (new_tx, new_rx) = mpsc::channel::<Vec<i16>>();
    let (attempt_tx, attempt_rx) = mpsc::channel::<()>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Mutex::new(gate_rx);
    let (final_gate_tx, final_gate_rx) = mpsc::channel::<()>();
    let final_gate = Mutex::new(final_gate_rx);
    let (b_sent_tx, b_sent_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            let mut went_away = false;
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = audio_samples(&message) {
                    let _ = old_tx.send(Heard::Audio(samples));
                    if matches!(switch, Switch::ByGoAway) && !went_away {
                        went_away = true;
                        let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                    }
                } else if is_stream_end(&message) {
                    let _ = old_tx.send(Heard::StreamEnd);
                    let _ = final_gate.lock().expect("bramka finału").recv();
                    let _ = ws.send(final_message("A-final"));
                    while next_json(&mut ws).is_some() {}
                    return;
                }
            }
        } else {
            let _ = attempt_tx.send(());
            let _ = gate.lock().expect("bramka połączenia").recv();
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            // Interim i finał nowej sesji wysyłamy od razu, jeszcze przed finałem starej.
            let _ = ws.send(interim_message("B-interim"));
            let _ = ws.send(final_message("B-final"));
            let _ = b_sent_tx.send(());
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = audio_samples(&message) {
                    let _ = new_tx.send(samples);
                }
            }
        }
    });
    let mut config = local_config(addr);
    if matches!(switch, Switch::ByLimit) {
        config.knobs.session_limit = Duration::from_millis(300);
    }
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 1600));
    // Pierwsza sesja dostaje pierwszą porcję.
    assert_eq!(wait_audio(&old_rx, 1600), expected(0, 1600));
    // Nowa sesja wisi na bramce handshake'u; audio w tym czasie ma iść do starej.
    attempt_rx.recv_timeout(WAIT).expect("łączenie nowej sesji");
    stt.push(&ramp(1600, 1600));
    assert_eq!(
        wait_audio(&old_rx, 1600),
        expected(1600, 1600),
        "audio w czasie łączenia nie może ginąć"
    );
    gate_tx.send(()).expect("otwarcie bramki");
    b_sent_rx
        .recv_timeout(WAIT)
        .expect("nowa sesja wysłała finał");
    final_gate_tx.send(()).expect("otwarcie bramki finału");
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        finals(events).len() == 2
    }));
    assert_eq!(
        events,
        vec![
            TranscriptEvent::Final("A-final".into()),
            TranscriptEvent::Interim("B-interim".into()),
            TranscriptEvent::Final("B-final".into()),
        ],
        "finały starej sesji idą pierwsze"
    );
    // Po przełączeniu kolejne porcje idą już do nowej sesji.
    stt.push(&ramp(3200, 1600));
    let mut new = Vec::new();
    while new.len() < 1600 {
        new.extend(new_rx.recv_timeout(WAIT).expect("nowa sesja dostaje audio"));
    }
    assert_eq!(new, expected(3200, 1600));
}

#[test]
fn session_change_by_limit_keeps_audio_and_orders_finals() {
    switch_session_keeps_audio_flowing_and_orders_finals(Switch::ByLimit);
}

#[test]
fn session_change_by_go_away_keeps_audio_and_orders_finals() {
    switch_session_keeps_audio_flowing_and_orders_finals(Switch::ByGoAway);
}

#[test]
fn dropped_connection_replays_every_unconfirmed_portion_in_order() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut portions = 0;
            while portions < 2 {
                let Some(message) = next_json(&mut ws) else {
                    return;
                };
                if audio_samples(&message).is_some() {
                    portions += 1;
                }
            }
            // Zrywamy połączenie bez ramki zamknięcia.
            let _ = first_tx.send(());
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = audio_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 3200));
    first_rx
        .recv_timeout(WAIT)
        .expect("pierwsza sesja odebrała dwie porcje");
    stt.push(&ramp(3200, 1600));
    let mut received = Vec::new();
    while received.len() < 4800 {
        received.extend(
            second_rx
                .recv_timeout(WAIT)
                .expect("druga sesja dostaje dane ponownie"),
        );
    }
    assert_eq!(received, expected(0, 4800));
}

#[test]
fn reconnect_buffer_keeps_the_newest_audio_within_the_limit_and_counts_the_rest() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (attempt_tx, attempt_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Mutex::new(gate_rx);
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
                if audio_samples(&message).is_some() {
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
            if let Some(samples) = audio_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.buffer_limit = Duration::from_secs(1);
    config.knobs.connect_timeout = Duration::from_secs(5);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 3200));
    first_rx
        .recv_timeout(WAIT)
        .expect("pierwsza sesja odebrała dwie porcje");
    attempt_rx
        .recv_timeout(WAIT)
        .expect("klient ponawia połączenie po zerwaniu");
    // 3 s audio w czasie zerwania: bufor 1 s zostawia najnowsze próbki, reszta jest policzona.
    stt.push(&ramp(3200, 48_000));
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
    assert_eq!(stt.dropped_ms(), 2_200);
    assert_eq!(stt.lost_ms(), 2_200, "nadmiar bufora to zgubiona mowa");
}

#[test]
fn rejected_key_gives_one_polish_message_and_no_retries() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let _ = accept_ws(stream, Some(401), seen_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.retry_after = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert_eq!(unavailable_count(&events), 1);
    let TranscriptEvent::Unavailable(EngineError::Unavailable(message)) = &events[0] else {
        panic!(
            "oczekiwano Unavailable z komunikatem, jest: {:?}",
            events[0]
        );
    };
    assert!(message.contains("klucz"), "komunikat o kluczu: {message}");
    assert!(!format!("{events:?}").contains(KEY));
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
fn temporary_error_gives_unavailable_then_connected_when_the_service_is_back() {
    let addr = serve(move |index, stream| {
        if index == 0 {
            let _ = accept_ws(stream, Some(503), discard());
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        // Transkrypt dowodzi, że sesja działa, więc klient zgłasza `Connected`.
        let _ = ws.send(final_message("znowu działa"));
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        events.contains(&TranscriptEvent::Connected)
    }));
    assert_eq!(unavailable_count(&events), 1);
    let unavailable = events
        .iter()
        .position(|event| matches!(event, TranscriptEvent::Unavailable(_)))
        .expect("najpierw Unavailable");
    let connected = events
        .iter()
        .position(|event| *event == TranscriptEvent::Connected)
        .expect("potem Connected");
    assert!(unavailable < connected);
    assert!(
        events.iter().all(|event| !matches!(
            event,
            TranscriptEvent::Unavailable(EngineError::Unavailable(message)) if message.contains("klucz")
        )),
        "błąd 503 nie jest błędem klucza"
    );
}

#[test]
fn silent_service_gives_one_unavailable_after_connect_timeout_and_retries_quietly() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, _closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(200);
    config.knobs.retry_after = Duration::from_millis(100);
    let mut stt = GeminiLiveStt::with_config(config);
    for _ in 0..3 {
        accepted_rx
            .recv_timeout(WAIT)
            .expect("kolejna próba połączenia");
    }
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    // Ponowienia trwają dalej; kolejnego zdarzenia `Unavailable` być nie może.
    let quiet_until = Instant::now() + Duration::from_millis(300);
    while Instant::now() < quiet_until {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(
        events,
        vec![TranscriptEvent::Unavailable(EngineError::Timeout)]
    );
}

#[test]
fn flapping_server_keeps_backoff_and_still_reports_unavailable() {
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
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_secs(1);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| unavailable_count(events)
            > 0),
        "brak Unavailable: {events:?}"
    );
    let mut connections = 0;
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline && count_rx.recv_timeout(Duration::from_millis(100)).is_ok() {
        connections += 1;
    }
    assert!(connections < 10, "zbyt wiele połączeń: {connections}");
}

#[test]
fn close_1008_without_auth_words_is_still_a_rejected_key() {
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
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(
        matches!(
            &events[0],
            TranscriptEvent::Unavailable(EngineError::Unavailable(message)) if message.contains("klucz")
        ),
        "1008 bez słów o kluczu to nadal odrzucony klucz: {:?}",
        events[0]
    );
}

#[test]
fn close_1008_about_quota_is_temporary_and_retried() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, seen_tx.clone()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.close(Some(CloseFrame {
            code: 1008.into(),
            reason: "You exceeded your current quota".into(),
        }));
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(
        events.iter().all(|event| !matches!(
            event,
            TranscriptEvent::Unavailable(EngineError::Unavailable(message)) if message.contains("klucz")
        )),
        "limit to nie zły klucz: {events:?}"
    );
    seen_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    seen_rx.recv_timeout(WAIT).expect("limit jest ponawiany");
}

#[test]
fn http_403_with_quota_text_is_temporary() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let _ = accept_ws_with_body(stream, Some(403), "quota exceeded", seen_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(
        events.iter().all(|event| !matches!(
            event,
            TranscriptEvent::Unavailable(EngineError::Unavailable(message)) if message.contains("klucz")
        )),
        "limit to nie zły klucz: {events:?}"
    );
    seen_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    seen_rx.recv_timeout(WAIT).expect("limit jest ponawiany");
}

#[test]
fn retry_after_is_respected_once_unavailable_was_reported() {
    let (times_tx, times_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |_, stream| {
        let _ = times_tx.send(Instant::now());
        let _ = accept_ws(stream, Some(503), discard());
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    // Wyraźnie powyżej sufitu zwykłego backoffu (3 s): mutant „retry_after zastąpiony
    // backoffem” musi dać odstęp krótszy niż próg.
    config.knobs.retry_after = Duration::from_secs(4);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    let notified = Instant::now();
    // Pierwsza próba po powiadomieniu mogła być zaplanowana jeszcze przed nim;
    // mierzymy odstęp od niej do następnej.
    let mut first = None;
    while first.is_none() {
        let time = times_rx.recv_timeout(WAIT).expect("próba połączenia");
        if time >= notified {
            first = Some(time);
        }
    }
    let next = times_rx
        .recv_timeout(Duration::from_secs(8))
        .expect("kolejna próba");
    let gap = next.duration_since(first.expect("pierwsza próba po powiadomieniu"));
    assert!(
        gap >= Duration::from_secs(3) + Duration::from_millis(500),
        "odstęp {gap:?} nie respektuje retry_after (4 s)"
    );
}

#[test]
fn outage_audio_is_counted_as_dropped() {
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
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_secs(1);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    stt.push(&ramp(0, 1600));
    let deadline = Instant::now() + WAIT;
    while stt.dropped_ms() == 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(stt.dropped_ms(), 100, "audio z przerwy jest policzone");
    assert_eq!(stt.lost_ms(), 0, "przerwę przejmują segmenty");
}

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
            // Tylko pierwsze przełączenie: goAway po pierwszym audio, potem cisza.
            let mut went_away = false;
            while let Some(message) = next_json(&mut ws) {
                if !went_away && audio_samples(&message).is_some() {
                    went_away = true;
                    let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                }
                if is_stream_end(&message) {
                    let _ = stream_end_tx.send(());
                }
            }
        } else {
            // Nowa sesja od razu oddaje finał; musi czekać na koniec drenażu starej.
            let _ = ws.send(final_message("B-final"));
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_millis(200);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 3200));
    stream_end_rx
        .recv_timeout(WAIT)
        .expect("stara sesja dostała audioStreamEnd");
    let started = Instant::now();
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        !finals(events).is_empty()
    }));
    let elapsed = started.elapsed();
    assert!(
        elapsed >= Duration::from_millis(100),
        "finał oddany przed terminem drenażu: {elapsed:?}"
    );
    assert!(
        elapsed < Duration::from_secs(3),
        "drenaż trwał {elapsed:?} zamiast drain_limit"
    );
}

#[test]
fn silent_connection_is_detected_by_missing_pong_and_audio_is_replayed_or_counted() {
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release = Mutex::new(release_rx);
    let (stopped_tx, stopped_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            // Dwie porcje, potem cisza: nie czytamy, więc Pingi zostają bez Pongów.
            let mut portions = 0;
            while portions < 2 {
                let Some(message) = next_json(&mut ws) else {
                    return;
                };
                if audio_samples(&message).is_some() {
                    portions += 1;
                }
            }
            let _ = stopped_tx.send(());
            let _ = release.lock().expect("bramka").recv();
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = audio_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.pong_timeout = Duration::from_millis(300);
    config.knobs.buffer_limit = Duration::from_millis(200);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 8000));
    stopped_rx
        .recv_timeout(WAIT)
        .expect("pierwsza sesja przestała czytać");
    let mut received = Vec::new();
    while received.len() < 3200 {
        received.extend(
            second_rx
                .recv_timeout(WAIT)
                .expect("druga sesja dostaje niepotwierdzone audio"),
        );
    }
    assert_eq!(received, expected(4800, 3200), "najnowsze próbki wracają");
    assert_eq!(
        received.len() + stt.dropped_ms() as usize * 16,
        8000,
        "każda próbka albo wróciła, albo jest policzona"
    );
    let _ = release_tx.send(());
}

#[test]
fn stop_returns_within_a_second_and_closes_the_socket_when_the_server_hangs() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    accepted_rx
        .recv_timeout(WAIT)
        .expect("połączenie z wiszącym serwerem");
    let pushed = Instant::now();
    stt.push(&ramp(0, 16_000));
    assert!(
        pushed.elapsed() < Duration::from_millis(100),
        "push nie blokuje"
    );
    let started = Instant::now();
    stt.stop();
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        started.elapsed()
    );
    closed_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("serwer widzi zamknięcie gniazda");
    let _ = stt.poll();
}

#[test]
fn dropping_the_client_with_a_hanging_server_is_quick_too() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let stt = GeminiLiveStt::with_config(local_config(addr));
    accepted_rx
        .recv_timeout(WAIT)
        .expect("połączenie z wiszącym serwerem");
    let started = Instant::now();
    drop(stt);
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "drop trwał {:?}",
        started.elapsed()
    );
    closed_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("serwer widzi zamknięcie gniazda");
}

#[test]
fn stop_during_a_hanging_tls_handshake_returns_within_a_second() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut config = GeminiLiveConfig::new(KEY.to_owned(), "pl");
    config.knobs.endpoint = format!("wss://127.0.0.1:{}{PATH}", addr.port());
    let mut stt = GeminiLiveStt::with_config(config);
    accepted_rx
        .recv_timeout(WAIT)
        .expect("handshake TLS w toku");
    let started = Instant::now();
    stt.stop();
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        started.elapsed()
    );
    closed_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("wątek handshake'u zniknął i zamknął gniazdo");
}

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
        // Po zwolnieniu czytamy zapas z bufora i czekamy na koniec.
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
    let mut stt = GeminiLiveStt::with_config(config);
    setup_rx.recv_timeout(WAIT).expect("sesja otwarta");
    // 300 s audio: bufor gniazda się zapełnia i zapis się blokuje.
    stt.push(&ramp(0, 16_000 * 300));
    thread::sleep(Duration::from_millis(500));
    let started = Instant::now();
    stt.stop();
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        started.elapsed()
    );
    release_tx.send(()).expect("zwolnienie serwera");
    closed_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("wątek roboczy zniknął i zamknął gniazdo");
}

#[test]
fn key_and_url_stay_out_of_events_errors_and_debug_output() {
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
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(
        matches!(
            &events[0],
            TranscriptEvent::Unavailable(EngineError::Unavailable(message)) if message.contains("klucz")
        ),
        "trwały błąd klucza: {:?}",
        events[0]
    );
    assert!(!config_debug.contains(KEY));
    assert!(!format!("{stt:?}").contains(KEY));
    assert!(!format!("{events:?}").contains(KEY));
}

#[test]
fn plain_ws_is_refused_for_hosts_other_than_loopback() {
    let mut config = GeminiLiveConfig::new(KEY.to_owned(), "pl");
    config.knobs.endpoint = "ws://example.com/bidi".to_owned();
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    assert!(
        matches!(
            &events[0],
            TranscriptEvent::Unavailable(EngineError::Failed(_))
        ),
        "adres ws:// spoza pętli zwrotnej jest odrzucany: {:?}",
        events[0]
    );
}

/// Serwer dający `goAway` po pierwszym audio ma się przełączyć raz, a stara sesja ma
/// oddać oba finały (drugi przychodzi 100 ms po pierwszym), zanim nowa odda swój.
#[test]
fn drain_waits_for_the_second_final_of_the_old_session() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index > 0 {
            // Nowa sesja od razu oddaje finał; musi czekać na oba finały starej.
            let _ = ws.send(final_message("B"));
        }
        let mut went_away = false;
        while let Some(message) = next_json(&mut ws) {
            if index == 0 {
                if !went_away && audio_samples(&message).is_some() {
                    went_away = true;
                    let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                }
                if is_stream_end(&message) {
                    let _ = ws.send(final_message("A1"));
                    thread::sleep(Duration::from_millis(100));
                    let _ = ws.send(final_message("A2"));
                }
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 3200));
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| finals(events).len() >= 3),
        "brak wszystkich finałów: {events:?}"
    );
    assert_eq!(finals(&events), vec!["A1", "A2", "B"]);
}

/// `generationComplete` bez finału też kończy drenaż przed `drain_limit`.
#[test]
fn generation_complete_ends_the_drain_without_a_final() {
    let (stream_end_tx, stream_end_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut went_away = false;
            while let Some(message) = next_json(&mut ws) {
                if !went_away && audio_samples(&message).is_some() {
                    went_away = true;
                    let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                }
                if is_stream_end(&message) {
                    let _ = stream_end_tx.send(());
                    let _ = ws.send(server_json(
                        json!({"serverContent": {"generationComplete": true}}),
                    ));
                }
            }
        } else {
            let _ = ws.send(final_message("B-final"));
            while next_json(&mut ws).is_some() {}
        }
    });
    let mut config = local_config(addr);
    // Bez `generationComplete` finał nowej sesji czekałby pełne 10 s.
    config.knobs.drain_limit = Duration::from_secs(10);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 3200));
    stream_end_rx
        .recv_timeout(WAIT)
        .expect("stara sesja dostała audioStreamEnd");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| !finals(events).is_empty()),
        "drenaż nie skończył się po generationComplete: {events:?}"
    );
}

/// Przełączenie nie może wyrzucić porcji, których Pong nie potwierdził: każda próbka
/// albo wraca do nowej sesji, albo jest policzona w `dropped_ms`.
#[test]
fn switch_counts_old_session_audio_that_was_never_confirmed() {
    let (go_tx, go_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            // Jedna porcja odebrana, potem goAway i cisza: serwer nie czyta dalej.
            let _ = next_json(&mut ws);
            let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "0s"}})));
            let _ = go_tx.send(());
            thread::sleep(Duration::from_millis(400));
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = audio_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 16_000));
    go_rx.recv_timeout(WAIT).expect("goAway wysłany");
    thread::sleep(Duration::from_millis(1000));
    stt.push(&ramp(16_000, 1600));
    let mut got = 0;
    while let Ok(samples) = second_rx.recv_timeout(Duration::from_millis(700)) {
        got += samples.len();
    }
    let accounted = got + stt.dropped_ms() as usize * 16;
    assert!(
        accounted >= 16_000,
        "audio zgubione bez licznika: odebrano {got}, policzono {} ms",
        stt.dropped_ms()
    );
}

/// `goAway` tuż po `setupComplete` nie może omijać backoffu: w 3 s najwyżej 3 połączenia,
/// a finały wszystkich sesji wychodzą w kolejności.
#[test]
fn go_away_after_every_setup_is_backed_off_and_finals_stay_ordered() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "10s"}})));
        while let Some(message) = next_json(&mut ws) {
            if is_stream_end(&message) {
                // Finał dopiero po przełączeniu: drenaż dostaje tekst i kończy się po ciszy.
                let _ = ws.send(final_message(&format!("F{index}")));
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    thread::sleep(Duration::from_secs(3));
    let connections = conn_rx.try_iter().count();
    assert!(connections <= 3, "burza połączeń: {connections} w 3 s");
    let expected_finals: Vec<String> = (0..connections).map(|index| format!("F{index}")).collect();
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| finals(events).len()
            >= connections),
        "brak finałów: {events:?}"
    );
    assert!(
        finals(&events).starts_with(&expected_finals),
        "kolejność finałów: {:?} zamiast {expected_finals:?}",
        finals(&events)
    );
}

/// Zdrowa, milcząca sesja żyje dłużej niż `connect_timeout`, po czym spada raz i zaraz
/// wraca: to nie może od razu dawać `Unavailable` (zegar przerwy startuje od utraty).
#[test]
fn a_drop_after_a_healthy_silent_session_restarts_the_outage_clock() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            // Zdrowa sesja żyje dłużej niż connect_timeout: czyta 1200 ms i odpowiada na Pingi, potem jedno zerwanie.
            let _ = ws
                .get_ref()
                .set_read_timeout(Some(Duration::from_millis(20)));
            let until = Instant::now() + Duration::from_millis(1200);
            while Instant::now() < until {
                let _ = ws.read();
                let _ = ws.flush();
            }
            return;
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_secs(1);
    config.knobs.ping_every = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    conn_rx
        .recv_timeout(WAIT)
        .expect("po zerwaniu klient łączy się znowu");
    thread::sleep(Duration::from_millis(100));
    let events = stt.poll();
    assert_eq!(
        unavailable_count(&events),
        0,
        "Unavailable zaraz po zerwaniu zdrowej sesji: {events:?}"
    );
}

/// 1008 po dostarczonym transkrypcie to zwykłe zerwanie (bezczynność, uśpiony laptop),
/// a nie trwały błąd klucza.
#[test]
fn close_1008_after_a_transcript_is_a_normal_reconnect() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(final_message("działa"));
        let _ = ws.close(Some(CloseFrame {
            code: 1008.into(),
            reason: "Connection closed due to inactivity".into(),
        }));
        while next_json(&mut ws).is_some() {}
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        !finals(events).is_empty()
    }));
    conn_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    conn_rx
        .recv_timeout(WAIT)
        .expect("po 1008 z transkryptem klient łączy się znowu");
    assert!(
        events
            .iter()
            .all(|event| !matches!(event, TranscriptEvent::Unavailable(_))),
        "1008 po transkrypcie nie jest trwałym błędem: {events:?}"
    );
}

/// Wolne, ale żywe łącze z zapasem audio nie jest martwe: Pongi są czytane między porcjami.
#[test]
fn slow_uplink_backlog_is_not_a_dead_connection() {
    let (conn_tx, conn_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = conn_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        loop {
            match ws.read() {
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => thread::sleep(Duration::from_millis(2)),
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.buffer_limit = Duration::from_secs(600);
    config.knobs.ping_every = Duration::from_millis(100);
    config.knobs.pong_timeout = Duration::from_secs(1);
    let mut stt = GeminiLiveStt::with_config(config);
    conn_rx.recv_timeout(WAIT).expect("pierwsze połączenie");
    thread::sleep(Duration::from_millis(100));
    // 80 s audio w kolejce: zapas na dłużej niż cały test.
    stt.push(&ramp(0, 1600 * 800));
    thread::sleep(Duration::from_millis(2500));
    let reconnects = conn_rx.try_iter().count();
    assert_eq!(
        reconnects,
        0,
        "żywe, wolne połączenie uznane za martwe: {:?}",
        stt.poll()
    );
}

/// Otwarta sesja nie może dostać `Unavailable`, nawet gdy minie `connect_timeout`.
#[test]
fn an_open_session_is_never_reported_unavailable() {
    let (ready_tx, ready_rx) = mpsc::channel::<()>();
    let (live_tx, live_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        // Uzgadnianie skończone: dopiero teraz pchanie porcji ma sens.
        let _ = ready_tx.send(());
        // Sygnał, że sesja naprawdę żyje: porcja audio przeszła przez gniazdo.
        while let Some(message) = next_json(&mut ws) {
            if audio_samples(&message).is_some() {
                let _ = live_tx.send(());
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    // Krótkie limity, żeby po wolnym łączeniu test doszedł do żywej sesji w terminie WAIT:
    // dowód życia zwalnia kolejkę, a nieudana próba wraca szybko.
    config.knobs.retry_after = Duration::from_millis(50);
    config.knobs.proven_after = Duration::from_millis(250);
    let mut stt = GeminiLiveStt::with_config(config);
    ready_rx
        .recv_timeout(WAIT)
        .expect("serwer wysłał setupComplete");
    // Wolne łączenie mogło odrzucić wcześniejsze porcje: pchamy, aż serwer potwierdzi jedną.
    let deadline = Instant::now() + WAIT;
    let mut offset = 0;
    loop {
        stt.push(&ramp(offset, 1600));
        offset += 1600;
        match live_rx.recv_timeout(Duration::from_millis(20)) {
            Ok(()) => break,
            Err(_) => assert!(Instant::now() < deadline, "sesja otwarta"),
        }
    }
    // Zdarzenia z wolnego łączenia nie dotyczą już otwartej sesji.
    let _ = stt.poll();
    thread::sleep(Duration::from_millis(300));
    let events = stt.poll();
    assert_eq!(
        unavailable_count(&events),
        0,
        "otwarta sesja zgłoszona jako niedostępna: {events:?}"
    );
}

/// Czyta ramki, aż trafi Ping; zwraca jego numer.
fn wait_ping(ws: &mut WebSocket<TcpStream>) -> Option<u64> {
    loop {
        match ws.read() {
            Ok(Message::Ping(payload)) => {
                return payload.as_ref().try_into().ok().map(u64::from_be_bytes);
            }
            Ok(Message::Close(_)) | Err(_) => return None,
            Ok(_) => {}
        }
    }
}

/// Pong potwierdza tylko porcje wysłane przed Pingiem o swoim numerze; późniejsza
/// porcja wraca po zerwaniu, a nie ginie.
#[test]
fn a_pong_confirms_only_portions_sent_before_its_ping() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (ping_tx, ping_rx) = mpsc::channel::<()>();
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index > 0 {
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = audio_samples(&message) {
                    let _ = second_tx.send(samples);
                }
            }
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if audio_samples(&message).is_some() {
                let _ = first_tx.send(());
                break;
            }
        }
        let Some(id) = wait_ping(&mut ws) else {
            return;
        };
        let _ = ping_tx.send(());
        // Dopiero po drugiej porcji potwierdzamy pierwszy Ping.
        while let Some(message) = next_json(&mut ws) {
            if audio_samples(&message).is_some() {
                break;
            }
        }
        let _ = ws.send(Message::Pong(id.to_be_bytes().to_vec().into()));
        thread::sleep(Duration::from_millis(50));
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_secs(1);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 1600));
    first_rx.recv_timeout(WAIT).expect("pierwsza porcja");
    ping_rx.recv_timeout(WAIT).expect("pierwszy Ping");
    stt.push(&ramp(1600, 1600));
    let mut received = Vec::new();
    while received.len() < 1600 {
        received.extend(
            second_rx
                .recv_timeout(WAIT)
                .expect("druga sesja dostaje niepotwierdzoną porcję"),
        );
    }
    assert_eq!(received, expected(1600, 1600));
}

/// Audio czekające w kolejce w chwili zgłoszenia przerwy jest policzone, nie po cichu
/// wyrzucone.
#[test]
fn audio_waiting_in_the_queue_when_the_outage_is_reported_is_counted() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let (closed_tx, _closed_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let _ = accepted_tx.send(());
        hang_until_closed(stream, closed_tx.clone());
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(100);
    config.knobs.retry_after = Duration::from_millis(100);
    let mut stt = GeminiLiveStt::with_config(config);
    accepted_rx.recv_timeout(WAIT).expect("próba połączenia");
    // Sesji jeszcze nie ma, więc porcja czeka w kolejce do zgłoszenia przerwy.
    stt.push(&ramp(0, 1600));
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        unavailable_count(events) > 0
    }));
    // Porcja mogła dojść tuż po zgłoszeniu przerwy; licznik ma ją objąć w obu kolejnościach.
    let deadline = Instant::now() + WAIT;
    while stt.dropped_ms() == 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(2));
    }
    assert!(
        stt.dropped_ms() >= 100,
        "kolejka odrzucona bez licznika: {} ms",
        stt.dropped_ms()
    );
}

/// Usługa przyjmuje połączenie i milknie: każda sesja kończy się brakiem Ponga. Zegar przerwy
/// ma biec dalej, inaczej klient łączyłby się bez końca i bez ostrzeżenia.
#[test]
fn a_service_that_never_answers_a_ping_is_reported_unavailable() {
    let connections = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&connections);
    let addr = serve(move |_, stream| {
        count.fetch_add(1, Ordering::SeqCst);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        // Socket zostaje otwarty, ale nikt go nie czyta, więc Pong nie wraca.
        thread::sleep(WAIT);
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(1000);
    config.knobs.pong_timeout = Duration::from_millis(1100);
    config.knobs.ping_every = Duration::from_millis(50);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| unavailable_count(events)
            > 0),
        "brak ostrzeżenia: {events:?}"
    );
    let attempts = connections.load(Ordering::SeqCst);
    assert!(
        attempts < 3,
        "za dużo prób przed ostrzeżeniem ({attempts}): zegar przerwy musi biec przez nieudane próby, {events:?}"
    );
}

/// Sesja, która żyje `proven_after` bez transkryptu, też dowodzi, że działa:
/// przerwa się kończy i leci `Connected`.
#[test]
fn a_silent_session_proves_itself_after_the_proven_after_limit() {
    let addr = serve(move |index, stream| {
        if index == 0 {
            let (closed_tx, _closed_rx) = mpsc::channel::<()>();
            hang_until_closed(stream, closed_tx);
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(50);
    config.knobs.retry_after = Duration::from_millis(50);
    config.knobs.proven_after = Duration::from_millis(150);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| events
            .contains(&TranscriptEvent::Connected)),
        "brak Connected po proven_after: {events:?}"
    );
}

/// Zegar przerwy biegnie przez nieudane próby: `Unavailable` ma paść około
/// `connect_timeout` po zerwaniu, a nie dopiero po wydłużonych backoffach.
#[test]
fn the_outage_clock_keeps_running_across_failed_attempts() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (lost_tx, lost_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = first_tx.send(());
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            let _ = next_json(&mut ws);
            let _ = lost_tx.send(());
            return;
        }
        // Kolejne próby padają od razu: zerwany handshake.
        drop(stream);
    });
    let mut config = local_config(addr);
    config.knobs.connect_timeout = Duration::from_millis(800);
    config.knobs.retry_after = Duration::from_millis(100);
    let mut stt = GeminiLiveStt::with_config(config);
    first_rx.recv_timeout(WAIT).expect("pierwsza sesja");
    stt.push(&ramp(0, 1600));
    lost_rx.recv_timeout(WAIT).expect("zerwanie");
    let lost = Instant::now();
    let mut events = Vec::new();
    while lost.elapsed() < Duration::from_millis(1300) {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        unavailable_count(&events) > 0,
        "brak Unavailable po 1,3 s od zerwania: {events:?}"
    );
}

/// Produkcyjne limity: serwer przyjmuje `setup`, po czym zamyka 1011. Seria takich
/// zerwań to jedna przerwa, więc po `connect_timeout` musi paść `Unavailable`.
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
    // Domyślne pokrętła jak w produkcji: connect_timeout (5 s) dłuższy niż sufit backoffu (3 s).
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let started = Instant::now();
    let mut events = Vec::new();
    while started.elapsed() < Duration::from_secs(25) && events.is_empty() {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(20));
    }
    assert!(
        !events.is_empty(),
        "brak Unavailable w 25 s; połączeń: {}",
        count_rx.try_iter().count()
    );
}

/// Po zwykłym przełączeniu milcząca sesja też musi dojść do stanu „udowodniona”:
/// 1008 po `proven_after` to zerwanie, nie trwały błąd klucza.
#[test]
fn silent_session_after_a_switch_closed_1008_is_not_a_key_error() {
    let (count_tx, count_rx) = mpsc::channel::<usize>();
    let addr = serve(move |index, stream| {
        let _ = count_tx.send(index);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(final_message("A"));
            let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "10s"}})));
        }
        if index == 1 {
            thread::sleep(Duration::from_millis(1500));
            let _ = ws.close(Some(CloseFrame {
                code: 1008.into(),
                reason: "Connection closed due to inactivity".into(),
            }));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.proven_after = Duration::from_millis(300);
    let mut stt = GeminiLiveStt::with_config(config);
    let mut events = Vec::new();
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(5) {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        unavailable_count(&events),
        0,
        "{events:?}; połączeń: {}",
        count_rx.try_iter().count()
    );
}

/// Stara sesja jeszcze drenuje, gdy nowa dostaje 1008: finał starej nie może zginąć.
#[test]
fn draining_final_survives_when_the_new_session_is_closed_1008() {
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let _ = ws.send(final_message("A1"));
            let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "10s"}})));
            while let Some(message) = next_json(&mut ws) {
                if is_stream_end(&message) {
                    thread::sleep(Duration::from_millis(300));
                    let _ = ws.send(final_message("A2"));
                }
            }
            return;
        }
        if index == 1 {
            thread::sleep(Duration::from_millis(100));
            let _ = ws.close(Some(CloseFrame {
                code: 1008.into(),
                reason: "The operation was aborted".into(),
            }));
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(4) {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(finals(&events), vec!["A1", "A2"]);
}

/// Żywa sesja dostaje goAway, a połączenie zastępcze jest odrzucone na trwałe (400):
/// żywa sesja dokończy transkrypcję, zanim błąd zostanie zgłoszony.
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
        let _ = ws.send(final_message("A1"));
        let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "50s"}})));
        thread::sleep(Duration::from_millis(500));
        let _ = ws.send(final_message("A2"));
        while next_json(&mut ws).is_some() {}
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    let mut events = Vec::new();
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(3) {
        events.extend(stt.poll());
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(finals(&events), vec!["A1", "A2"]);
}

/// Trzecie szybkie przełączenie: drenaż przekracza limit dwóch, więc najstarszy jest
/// kończony, a jego niepotwierdzone porcje trafiają do `dropped_ms` od razu.
#[test]
fn a_third_switch_finishes_the_oldest_drain_and_counts_its_audio() {
    let (heard_tx, heard_rx) = mpsc::channel::<()>();
    let (switched_tx, switched_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if audio_samples(&message).is_some() {
                let _ = heard_tx.send(());
                let _ = ws.send(final_message(&format!("F{index}")));
                let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "10s"}})));
            }
            if is_stream_end(&message) {
                let _ = switched_tx.send(());
                // Nie czyta dalej: Ping zostaje bez Ponga i porcje są niepotwierdzone.
                thread::sleep(Duration::from_secs(10));
                return;
            }
        }
    });
    let mut config = local_config(addr);
    // Drenaż nie może skończyć się sam przed sprawdzeniem.
    config.knobs.drain_limit = Duration::from_secs(30);
    config.knobs.ping_every = Duration::from_secs(60);
    let mut stt = GeminiLiveStt::with_config(config);
    for round in 0..3 {
        stt.push(&ramp(round * 1600, 1600));
        heard_rx.recv_timeout(WAIT).expect("sesja dostała porcję");
        switched_rx
            .recv_timeout(WAIT)
            .expect("przełączenie na następną sesję");
    }
    // `audioStreamEnd` wychodzi przed przycięciem drenażu, więc chwilę czekamy na licznik.
    let deadline = Instant::now() + WAIT;
    while stt.dropped_ms() == 0 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(
        stt.dropped_ms(),
        100,
        "najstarszy drenaż nie został zakończony i policzony"
    );
}

/// Pong w drenażu potwierdza porcje starej sesji: po normalnym przełączeniu nie wolno
/// policzyć ich jako odrzuconych.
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
            let _ = ws.send(final_message("B"));
        }
        while let Some(message) = next_json(&mut ws) {
            if index == 0 && audio_samples(&message).is_some() {
                let _ = heard_tx.send(());
                let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "10s"}})));
            }
            // Czytanie dalej: Ping dostaje Pong automatycznie.
        }
    });
    let mut config = local_config(addr);
    config.knobs.drain_limit = Duration::from_secs(1);
    config.knobs.ping_every = Duration::from_secs(60);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 1600));
    heard_rx
        .recv_timeout(WAIT)
        .expect("stara sesja dostała porcję");
    let mut events = Vec::new();
    assert!(
        collect_until(&mut stt, &mut events, |events| finals(events)
            .contains(&"B".to_owned())),
        "finał nowej sesji nie wyszedł po drenażu: {events:?}"
    );
    assert_eq!(
        stt.dropped_ms(),
        0,
        "potwierdzona porcja policzona jako odrzucona"
    );
}

/// `end_utterance` wysyła resztę krótszą niż porcja, potem `audioStreamEnd`; dźwięk po nim
/// idzie dalej tą samą sesją. Działa też dla dźwięku zebranego przed połączeniem.
/// Mutacja: `audioStreamEnd` przed resztą albo jego brak zmienia kolejność wiadomości.
#[test]
fn end_utterance_flushes_the_remainder_and_sends_stream_end_in_the_same_session() {
    let (heard_tx, heard_rx) = mpsc::channel::<Option<Vec<i16>>>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        while let Some(message) = next_json(&mut ws) {
            if is_stream_end(&message) {
                let _ = heard_tx.send(None);
            } else if let Some(samples) = audio_samples(&message) {
                let _ = heard_tx.send(Some(samples));
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 2300));
    stt.end_utterance();
    stt.push(&ramp(2300, 1600));
    for wanted in [
        Some(expected(0, 1600)),
        Some(expected(1600, 700)),
        None,
        Some(expected(2300, 1600)),
    ] {
        let heard = heard_rx.recv_timeout(WAIT).expect("wiadomość");
        let size = |message: &Option<Vec<i16>>| message.as_ref().map(Vec::len);
        assert_eq!(size(&heard), size(&wanted), "długość porcji; None = koniec");
        assert!(heard == wanted, "inne próbki w porcji");
    }
}

/// Wysyła Ping i czyta do jego Ponga: klient odebrał wszystko, co wysłano wcześniej.
/// `false` = klient zamknął połączenie.
fn client_caught_up(ws: &mut WebSocket<TcpStream>) -> bool {
    if ws.send(Message::Ping(b"odebrane".to_vec().into())).is_err() {
        return false;
    }
    loop {
        match ws.read() {
            Ok(Message::Pong(data)) if data.as_ref() == b"odebrane" => return true,
            Ok(_) => {}
            Err(_) => return false,
        }
    }
}

/// Przełączenie sesji w trakcie mowy.
struct Renewal {
    /// Czy przed ogonem zakończono osobną wypowiedź.
    ended: bool,
    /// Tekst przed ogonem; `None` = bez tekstu.
    first: Option<&'static str>,
    /// Czy usługa wysyła `generationComplete`.
    complete: bool,
    drain_limit: Duration,
    reply_time: Duration,
}

/// Stara sesja oddaje `first`, a potem ogon, później niż `DRAIN_QUIET`: czas odmierzają Pingi
/// klienta w nowej sesji, nie zegar testu.
fn renew(renewal: Renewal) {
    let Renewal {
        ended,
        first,
        complete,
        drain_limit,
        reply_time,
    } = renewal;
    let wanted_ends = 1 + usize::from(ended);
    const PINGS: usize = 14;
    let (first_done_tx, first_done_rx) = mpsc::channel::<()>();
    let first_done_rx = Mutex::new(first_done_rx);
    let (tail_tx, tail_rx) = mpsc::channel::<()>();
    let tail_rx = Mutex::new(tail_rx);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let answer = |ws: &mut WebSocket<TcpStream>, text: Option<&str>| {
            if let Some(text) = text {
                let _ = ws.send(final_message(text));
            }
            if complete {
                let _ = ws.send(server_json(
                    json!({"serverContent": {"generationComplete": true}}),
                ));
            }
        };
        if index == 0 {
            let mut ends = 0;
            let mut went_away = false;
            while ends < wanted_ends {
                let Some(message) = next_json(&mut ws) else {
                    return;
                };
                if is_stream_end(&message) {
                    ends += 1;
                } else if ends + 1 == wanted_ends && !went_away {
                    // Raz: każde kolejne `goAway` wydłuża pauzę przed nową sesją.
                    went_away = true;
                    let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                }
            }
            answer(&mut ws, first);
            let _ = client_caught_up(&mut ws);
            let _ = first_done_tx.send(());
            let _ = tail_rx.lock().unwrap().recv();
            answer(&mut ws, Some("ogon"));
            while next_json(&mut ws).is_some() {}
            return;
        }
        let _ = ws.send(final_message("nowa"));
        let _ = first_done_rx.lock().unwrap().recv();
        let mut pings = 0;
        if client_caught_up(&mut ws) {
            while pings < PINGS {
                match ws.read() {
                    Ok(Message::Ping(_)) => pings += 1,
                    Ok(_) => {}
                    Err(_) => return,
                }
            }
        }
        let _ = tail_tx.send(());
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_millis(50);
    config.knobs.drain_limit = drain_limit;
    config.knobs.reply_time = reply_time;
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 1600));
    if ended {
        stt.end_utterance();
    }
    stt.push(&ramp(1600, 1600));
    let mut events = Vec::new();
    assert!(
        // Drenaż trwa co najmniej `reply_time`; zapas zostaje dużo krótszy niż 20 s.
        (0..3).any(
            |_| collect_until(&mut stt, &mut events, |events| finals(events)
                .contains(&"nowa".to_owned()))
        ),
        "tekst nowej sesji nie wyszedł: {events:?}"
    );
    let wanted: Vec<&str> = first.into_iter().chain(["ogon", "nowa"]).collect();
    assert_eq!(finals(&events), wanted);
}

/// Jak [`renew`], gdy stara sesja jest winna dwa wyniki: zakończonej wypowiedzi i ogona.
fn renewal_with_two_results(first: Option<&'static str>, complete: bool, drain_limit: Duration) {
    renew(Renewal {
        ended: true,
        first,
        complete,
        drain_limit,
        reply_time: Duration::from_millis(1500),
    });
}

/// Drenaż czeka na wynik ogona także po finale i `generationComplete` wcześniejszej wypowiedzi.
/// Mutacja: zamknięcie na pierwszym `generationComplete` gubi „ogon".
#[test]
fn renewal_waits_for_the_tail_after_generation_complete_of_an_ended_utterance() {
    renewal_with_two_results(Some("koniec"), true, Duration::from_secs(20));
}

/// Jak wyżej, gdy usługa nie wysyła `generationComplete`.
/// Mutacja: zamknięcie 500 ms po pierwszym finale gubi „ogon".
#[test]
fn renewal_waits_for_the_tail_without_generation_complete() {
    renewal_with_two_results(Some("koniec"), false, Duration::from_secs(20));
}

/// Wypowiedź bez tekstu (samo `generationComplete`) też jest rozliczona, a ogon nie ginie.
#[test]
fn renewal_accepts_an_ended_utterance_without_text() {
    renewal_with_two_results(None, true, Duration::from_secs(20));
}

/// Wypowiedź bez żadnej odpowiedzi nie blokuje tekstu nowej sesji dłużej niż `drain_limit`.
#[test]
fn renewal_with_an_unanswered_utterance_ends_at_the_drain_limit() {
    renewal_with_two_results(None, false, Duration::from_secs(2));
}

/// Koniec bez odpowiedzi, starszy niż `reply_time`, nie zabiera ogonowi jego finału: drenaż kończy
/// się po ogonie, a nie po `drain_limit` (dłuższym niż termin testu).
/// Mutacja: rozliczanie finałów samą kolejnością czeka pełne 20 s.
#[test]
fn renewal_does_not_wait_for_an_utterance_that_was_never_answered() {
    renew(Renewal {
        ended: true,
        first: None,
        complete: false,
        drain_limit: Duration::from_secs(20),
        reply_time: Duration::from_millis(300),
    });
}

/// Usługa sama kończy wypowiedź tuż przed końcem ogona, więc jej finał wygląda jak odpowiedź na
/// ogon. Drenaż i tak czeka `reply_time`. Mutacja: samo `DRAIN_QUIET` po finale gubi „ogon".
#[test]
fn renewal_keeps_the_tail_after_a_self_finished_utterance() {
    for complete in [false, true] {
        renew(Renewal {
            ended: false,
            first: Some("sama"),
            complete,
            drain_limit: Duration::from_secs(20),
            reply_time: Duration::from_secs(5),
        });
    }
}

/// Pusty finał jest odpowiedzią: następny finał nie trafia na konto poprzedniej wypowiedzi.
/// Mutacja: pominięty pusty finał daje „druga" z `Covered(1)`.
#[test]
fn a_blank_final_answers_its_utterance() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let mut texts = [" ", "druga"].into_iter();
        while let Some(message) = next_json(&mut ws) {
            if is_stream_end(&message)
                && let Some(text) = texts.next()
            {
                let _ = ws.send(final_message(text));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.reply_time = Duration::from_secs(60);
    let mut stt = GeminiLiveStt::with_config(config);
    for start in [0, 1600] {
        stt.push(&ramp(start, 1600));
        stt.end_utterance();
    }
    let mut events = Vec::new();
    let _ = collect_until(&mut stt, &mut events, |events| {
        events.contains(&TranscriptEvent::Covered(2))
    });
    assert_eq!(
        events,
        vec![
            TranscriptEvent::Covered(1),
            TranscriptEvent::Final("druga".into()),
            TranscriptEvent::Covered(2),
        ]
    );
}

/// Końce wypowiedzi trzymają się swojego dźwięku: dwa czekające w kolejce nie zlewają się
/// w jeden, a po zerwaniu wracają razem z powtórzonymi porcjami.
/// Mutacja: jeden pamiętany koniec albo powtórka bez końców zmienia kolejność wiadomości.
#[test]
fn utterance_ends_stay_in_order_with_audio_across_a_reconnect() {
    let (heard_tx, heard_rx) = mpsc::channel::<(usize, Option<Vec<i16>>)>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let mut portions = 0;
        while let Some(message) = next_json(&mut ws) {
            let samples = audio_samples(&message);
            portions += usize::from(samples.is_some());
            let _ = heard_tx.send((index, samples));
            if index == 0 && portions == 4 {
                // Zerwanie bez Ponga: żadna porcja nie jest potwierdzona.
                return;
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.ping_every = Duration::from_secs(60);
    let mut stt = GeminiLiveStt::with_config(config);
    stt.push(&ramp(0, 2300));
    stt.end_utterance();
    stt.push(&ramp(2300, 500));
    stt.end_utterance();
    stt.push(&ramp(2800, 1600));
    for session in 0..2 {
        for wanted in [
            Some(expected(0, 1600)),
            Some(expected(1600, 700)),
            None,
            Some(expected(2300, 500)),
            None,
            Some(expected(2800, 1600)),
        ] {
            let (index, heard) = heard_rx.recv_timeout(WAIT).expect("wiadomość");
            let size = heard.as_ref().map(Vec::len);
            assert_eq!(
                (index, size),
                (session, wanted.as_ref().map(Vec::len)),
                "sesja i długość porcji; None = koniec"
            );
            assert!(heard == wanted, "inne próbki w porcji");
        }
    }
}

/// `Covered` po finale podaje numer wypowiedzi, na którą usługa odpowiedziała, a nie ostatniej
/// zakończonej.
#[test]
fn a_final_reports_which_utterance_it_covers() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let mut ends = 0;
        while let Some(message) = next_json(&mut ws) {
            if is_stream_end(&message) {
                ends += 1;
                if ends == 2 {
                    let _ = ws.send(final_message("pierwsza"));
                    let _ = ws.send(final_message("druga"));
                }
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    for start in [0, 1600] {
        stt.push(&ramp(start, 1600));
        stt.end_utterance();
    }
    let mut events = Vec::new();
    assert!(collect_until(&mut stt, &mut events, |events| {
        events.contains(&TranscriptEvent::Covered(2))
    }));
    assert_eq!(
        events,
        vec![
            TranscriptEvent::Final("pierwsza".into()),
            TranscriptEvent::Covered(1),
            TranscriptEvent::Final("druga".into()),
            TranscriptEvent::Covered(2),
        ]
    );
}

/// `discard_pending` każe zapomnieć zbuforowany i niepotwierdzony dźwięk: po zerwaniu
/// nowa sesja dostaje tylko audio wysłane po wywołaniu.
/// Mutacja: czyszczenie samej kolejki (bez porcji `in_flight`) powtarza stare audio.
#[test]
fn discard_pending_forgets_buffered_and_unconfirmed_audio() {
    let (first_tx, first_rx) = mpsc::channel::<()>();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let gate = Mutex::new(gate_rx);
    let (second_tx, second_rx) = mpsc::channel::<Vec<i16>>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        if index == 0 {
            let mut portions = 0;
            while portions < 2 {
                let Some(message) = next_json(&mut ws) else {
                    return;
                };
                if audio_samples(&message).is_some() {
                    portions += 1;
                }
            }
            let _ = first_tx.send(());
            // Zerwanie dopiero po wywołaniu discard_pending przez test.
            let _ = gate.lock().expect("bramka").recv();
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if let Some(samples) = audio_samples(&message) {
                let _ = second_tx.send(samples);
            }
        }
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 3200));
    first_rx
        .recv_timeout(WAIT)
        .expect("pierwsza sesja odebrała dwie porcje");
    stt.discard_pending();
    // Wątek roboczy przetworzył żądanie: stare porcje są policzone jako odrzucone.
    let deadline = Instant::now() + WAIT;
    while stt.dropped_ms() < 200 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(
        stt.dropped_ms(),
        200,
        "stare audio policzone jako odrzucone"
    );
    gate_tx.send(()).expect("zerwanie pierwszej sesji");
    stt.push(&ramp(3200, 1600));
    let mut received = Vec::new();
    while received.len() < 1600 {
        received.extend(
            second_rx
                .recv_timeout(WAIT)
                .expect("druga sesja dostaje tylko nowe audio"),
        );
    }
    assert_eq!(
        received,
        expected(3200, 1600),
        "stare audio nie wraca po zerwaniu"
    );
}

/// Zapomnienie dźwięku jest w kolejności z dźwiękiem, także gdy wątek roboczy jeszcze go nie
/// odebrał (np. stoi w zablokowanym zapisie do gniazda).
/// Mutacja: osobna flaga przepuszcza porcje, które czekały w kanale.
#[test]
fn discard_forgets_exactly_the_audio_pushed_before_it() {
    for _ in 0..10 {
        let (sent_tx, sent_rx) = mpsc::channel::<Vec<i16>>();
        let addr = serve(move |_, stream| {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            let _ = next_json(&mut ws);
            let _ = ws.send(setup_complete());
            while let Some(message) = next_json(&mut ws) {
                if let Some(samples) = audio_samples(&message) {
                    let _ = sent_tx.send(samples);
                }
            }
        });
        let mut stt = GeminiLiveStt::with_config(local_config(addr));
        stt.push(&ramp(0, 3200));
        stt.discard_pending();
        stt.push(&ramp(3200, 1600));
        let mut received = Vec::new();
        while received.len() < 1600 {
            received.extend(sent_rx.recv_timeout(WAIT).expect("dźwięk po zapomnieniu"));
        }
        assert!(
            received == expected(3200, 1600),
            "wysłano dźwięk sprzed zapomnienia"
        );
    }
}

/// Pauza tuż po odnowieniu sesji: tekst nowej sesji czekający na koniec starej i spóźniony finał
/// starej znikają razem z dźwiękiem, bo powstały z mowy sprzed pauzy.
/// Mutacje: `discard` bez czyszczenia `held` albo bez kończenia `draining`.
#[test]
fn discard_withdraws_texts_that_wait_for_a_session_switch() {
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
                if audio_samples(&message).is_some() {
                    let _ = ws.send(server_json(json!({"goAway": {"timeLeft": "1s"}})));
                }
                if is_stream_end(&message) {
                    break;
                }
            }
            // Stara sesja jest winna finał i oddaje go dopiero po wycofaniu dźwięku.
            let _ = old.lock().unwrap().recv();
            let _ = ws.send(final_message("stara sprzed pauzy"));
            while next_json(&mut ws).is_some() {}
            return;
        }
        let _ = ws.send(final_message("nowa sprzed pauzy"));
        // Pong wraca dopiero, gdy klient odebrał finał wysłany przed Pingiem.
        let _ = ws.send(Message::Ping(b"odebrane".to_vec().into()));
        while !matches!(ws.read(), Ok(Message::Pong(data)) if data.as_ref() == b"odebrane") {}
        let _ = ready_tx.send(());
        while let Some(message) = next_json(&mut ws) {
            if audio_samples(&message).is_some() {
                break;
            }
        }
        let _ = heard_tx.send(());
        let _ = resume.lock().unwrap().recv();
        let _ = ws.send(final_message("po pauzie"));
        while next_json(&mut ws).is_some() {}
    });
    let mut stt = GeminiLiveStt::with_config(local_config(addr));
    stt.push(&ramp(0, 3200));
    ready_rx.recv_timeout(WAIT).expect("tekst nowej sesji");
    let mut events = stt.poll();
    assert!(finals(&events).is_empty(), "tekst czeka na starą sesję");
    stt.discard_pending();
    // Dźwięk po wycofaniu na serwerze oznacza, że klient wykonał już wycofanie.
    stt.push(&ramp(3200, 1600));
    heard_rx.recv_timeout(WAIT).expect("dźwięk po wycofaniu");
    old_tx.send(()).expect("finał starej sesji");
    resume_tx.send(()).expect("finał po pauzie");
    assert!(collect_until(&mut stt, &mut events, |events| {
        finals(events).contains(&"po pauzie".to_string())
    }));
    assert_eq!(finals(&events), ["po pauzie"]);
}
