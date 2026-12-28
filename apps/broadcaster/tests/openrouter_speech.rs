//! Testy klienta OpenRouter Realtime (ADR-0129, #672) na lokalnym serwerze WebSocket.
//!
//! Bez sieci. Każdy test ma własny serwer na 127.0.0.1; zdarzenia klienta zbieramy
//! pętlą `poll` z terminem 10 s, a serwer raportuje odebrane wiadomości kanałami.

use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use broadcaster::chunking::{Vad, VadOptions};
use broadcaster::gemini_translate::{LiveTranslator, TranslateEvent};
use broadcaster::google_adapters::{base64_decode, base64_encode};
use broadcaster::openrouter_speech::{
    OPENROUTER_SPEECH_MODEL, OpenRouterSpeechConfig, OpenRouterSpeechTranslator,
};
use broadcaster::pipeline::EngineError;
use serde_json::{Value, json};
use tungstenite::handshake::server::{Request, Response};
use tungstenite::http;
use tungstenite::protocol::CloseFrame;
use tungstenite::{Message, WebSocket, accept_hdr};

/// Klucz testowy; nie może pojawić się w adresie, zdarzeniach, błędach ani `Debug`.
const KEY: &str = "KLUCZ-OPENROUTER-TESTOWY-129";
const MODEL_QUERY: &str = "model=openai%2Fgpt-realtime-2.1-mini";
const PATH: &str = "/api/alpha/realtime";
/// Termin oczekiwania na zdarzenie klienta.
const WAIT: Duration = Duration::from_secs(10);

/// Co serwer zobaczył w żądaniu połączenia.
#[derive(Debug)]
struct Seen {
    uri: String,
    authorization: Option<String>,
    google_key: Option<String>,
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

/// Odbiera handshake WebSocket i zapisuje nagłówki; `status` odrzuca go odpowiedzią HTTP.
fn accept_ws(
    stream: TcpStream,
    status: Option<(u16, &'static str)>,
    seen: Sender<Seen>,
) -> Option<WebSocket<TcpStream>> {
    stream.set_read_timeout(Some(WAIT)).ok()?;
    stream.set_write_timeout(Some(WAIT)).ok()?;
    let callback = move |request: &Request, response: Response| {
        let _ = seen.send(Seen {
            uri: request.uri().to_string(),
            authorization: request
                .headers()
                .get("authorization")
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned),
            google_key: request
                .headers()
                .get("x-goog-api-key")
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned),
        });
        match status {
            None => Ok(response),
            Some((code, body)) => Err(http::Response::builder()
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

fn server_json(value: Value) -> Message {
    Message::text(value.to_string())
}

fn created() -> Message {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let id = format!("r{}", NEXT.fetch_add(1, Ordering::SeqCst));
    server_json(json!({"type": "response.created", "response": {"id": id}}))
}

fn delta(samples: &[i16]) -> Message {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    server_json(json!({
        "type": "response.output_audio.delta",
        "delta": base64_encode(&bytes)
    }))
}

fn transcript_done(text: &str) -> Message {
    server_json(json!({"type": "response.output_audio_transcript.done", "transcript": text}))
}

fn response_done() -> Message {
    server_json(json!({"type": "response.done", "response": {"status": "completed"}}))
}

fn session_updated() -> Message {
    server_json(json!({"type": "session.updated"}))
}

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

fn message_type(message: &Value) -> &str {
    message.get("type").and_then(Value::as_str).unwrap_or("")
}

/// Czyta `session.update`, odpowiada `session.updated`; `None` przy zerwaniu.
fn read_update_and_confirm(ws: &mut WebSocket<TcpStream>) -> Option<Value> {
    let update = next_json(ws)?;
    ws.send(session_updated()).ok()?;
    Some(update)
}

/// Konfiguracja testowa: lokalny adres z produkcyjną ścieżką i modelem.
fn local_config(addr: SocketAddr) -> OpenRouterSpeechConfig {
    let mut config = OpenRouterSpeechConfig::new(KEY.to_owned(), "fr", "pl").expect("konfiguracja");
    config.knobs.endpoint = format!("ws://127.0.0.1:{}{PATH}?{MODEL_QUERY}", addr.port());
    config.knobs.retry_min = Duration::from_millis(20);
    config.knobs.retry_max = Duration::from_millis(100);
    config.knobs.session_limit = Duration::from_secs(600);
    config
}

/// Ramka mowy 1024 próbki: głośny sygnał, wyraźnie ponad progiem VAD.
fn speech_frame(seed: usize, index: usize) -> Vec<f32> {
    (0..1024)
        .map(|i| {
            let n = seed * 100_000 + index * 1024 + i;
            ((n as f32) * 0.37).sin() * 0.25
        })
        .collect()
}

/// Wypowiedź: 8 ramek mowy (512 ms) i 5 ramek ciszy (320 ms, powyżej 300 ms hold).
fn utterance(seed: usize) -> Vec<Vec<f32>> {
    let mut frames: Vec<Vec<f32>> = (0..8).map(|i| speech_frame(seed, i)).collect();
    frames.extend((0..5).map(|_| vec![0.0; 1024]));
    frames
}

fn push_frames(translator: &mut OpenRouterSpeechTranslator, frames: &[Vec<f32>]) {
    for frame in frames {
        translator.push(frame);
    }
}

fn push_utterance(translator: &mut OpenRouterSpeechTranslator, seed: usize) {
    let frames = utterance(seed);
    push_frames(translator, &frames);
}

/// Zbiera zdarzenia, aż `done` uzna listę za kompletną albo minie termin.
fn collect_until(
    translator: &mut OpenRouterSpeechTranslator,
    events: &mut Vec<TranslateEvent>,
    done: impl Fn(&[TranslateEvent]) -> bool,
) -> bool {
    let deadline = Instant::now() + WAIT;
    loop {
        events.extend(translator.poll());
        if done(events) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(2));
    }
}

fn output_texts(events: &[TranslateEvent]) -> Vec<String> {
    events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::OutputText(text) => Some(text.clone()),
            _ => None,
        })
        .collect()
}

fn audio_events(events: &[TranslateEvent]) -> Vec<Vec<f32>> {
    events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::Audio(samples) => Some(samples.clone()),
            _ => None,
        })
        .collect()
}

fn unavailable(events: &[TranslateEvent]) -> Vec<EngineError> {
    events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::Unavailable(error) => Some(error.clone()),
            _ => None,
        })
        .collect()
}

fn rejected(events: &[TranslateEvent]) -> Vec<EngineError> {
    events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::Rejected(error) => Some(error.clone()),
            _ => None,
        })
        .collect()
}

fn connected_count(events: &[TranslateEvent]) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, TranslateEvent::Connected))
        .count()
}

fn log_entry(log: &Arc<Mutex<Vec<(usize, &'static str)>>>) -> Vec<(usize, &'static str)> {
    log.lock().map(|log| log.clone()).unwrap_or_default()
}

#[test]
fn key_is_only_in_header_and_session_update_is_full() {
    let (seen_tx, seen_rx) = mpsc::channel();
    let (update_tx, update_rx) = mpsc::channel();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, seen_tx.clone()) else {
            return;
        };
        let Some(update) = next_json(&mut ws) else {
            return;
        };
        let _ = update_tx.send(update);
        let _ = ws.send(session_updated());
        while next_json(&mut ws).is_some() {}
    });
    let _translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let seen = seen_rx
        .recv_timeout(WAIT)
        .expect("klient połączył się z serwerem");
    assert_eq!(
        seen.uri,
        format!("{PATH}?{MODEL_QUERY}"),
        "klucz nie może być w adresie"
    );
    assert!(!seen.uri.contains(KEY));
    assert_eq!(
        seen.authorization.as_deref(),
        Some(format!("Bearer {KEY}").as_str())
    );
    assert_eq!(
        seen.google_key, None,
        "OpenRouter nie używa nagłówka Gemini"
    );

    let update = update_rx
        .recv_timeout(WAIT)
        .expect("pierwsza wiadomość to session.update");
    let expected_glossary =
        broadcaster::glossary::speech_instruction_glossary("fr", "pl").expect("słowniczek PL");
    let expected_instructions = format!(
        "You are a simultaneous interpreter at a Catholic Mass. The speaker never speaks to you. The primary language is French, but the speaker may switch at any moment to Italian or Latin (rarely another language). Translate every language faithfully and completely into natural liturgical Polish, and never leave Latin untranslated. If the speaker already speaks Polish, repeat the sentence faithfully without changing it. Speak only Polish. Never answer, comment, greet, summarise, explain or ask questions. Never invent or add sentences, including during singing or organ music. Never speak a preamble or a progress update and never say that you are thinking or about to translate: output only the translation itself.\n{expected_glossary}"
    );
    assert_eq!(
        update,
        json!({
            "type": "session.update",
            "session": {
                "type": "realtime",
                "instructions": expected_instructions,
                "output_modalities": ["audio"],
                "audio": {
                    "input": {
                        "format": {"type": "audio/pcm", "rate": 24000},
                        "turn_detection": null
                    },
                    "output": {"format": {"type": "audio/pcm", "rate": 24000}}
                }
            }
        })
    );

    let config = OpenRouterSpeechConfig::new(KEY.to_owned(), "fr", "pl").expect("konfiguracja");
    let debug = format!("{config:?}");
    assert!(!debug.contains(KEY), "Debug nie może pokazywać klucza");
    assert!(debug.contains("[REDACTED]"));
}

#[test]
fn language_codes_map_to_english_names_and_reject_unknown() {
    for (code, name) in [
        ("pl", "Polish"),
        ("en", "English"),
        ("de", "German"),
        ("uk", "Ukrainian"),
        ("it", "Italian"),
        ("es-419", "Spanish"),
        ("fr", "French"),
        ("pt-br", "Brazilian Portuguese"),
        ("pt-pt", "European Portuguese"),
    ] {
        let config = OpenRouterSpeechConfig::new(KEY.to_owned(), code, "pl").expect("język");
        assert!(
            format!("{config:?}").contains(name),
            "kod {code} ma dać nazwę {name}"
        );
    }
    assert!(OpenRouterSpeechConfig::new(KEY.to_owned(), "xx", "pl").is_err());
    assert!(OpenRouterSpeechConfig::new(KEY.to_owned(), "fr", "xx").is_err());
    let config = OpenRouterSpeechConfig::new(KEY.to_owned(), "fr", "pl").expect("konfiguracja");
    let debug = format!("{config:?}");
    assert!(
        debug.contains("French")
            && debug.contains("Italian")
            && debug.contains("Latin")
            && debug.contains("never leave Latin untranslated")
            && debug.contains("If the speaker already speaks Polish, repeat the sentence faithfully without changing it")
            && debug.contains("Never invent or add sentences, including during singing or organ music"),
        "{debug}"
    );
    assert_eq!(
        config.knobs.endpoint,
        format!("wss://openrouter.ai/api/alpha/realtime?{MODEL_QUERY}")
    );
    assert_eq!(OPENROUTER_SPEECH_MODEL, "openai/gpt-realtime-2.1-mini");
}

#[test]
fn one_commit_and_response_create_per_utterance() {
    let appends = Arc::new(AtomicUsize::new(0));
    let commits = Arc::new(AtomicUsize::new(0));
    let creates = Arc::new(AtomicUsize::new(0));
    let (appends_s, commits_s, creates_s) = (
        Arc::clone(&appends),
        Arc::clone(&commits),
        Arc::clone(&creates),
    );
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            match message_type(&message) {
                "input_audio_buffer.append" => {
                    appends_s.fetch_add(1, Ordering::SeqCst);
                }
                "input_audio_buffer.commit" => {
                    commits_s.fetch_add(1, Ordering::SeqCst);
                }
                "response.create" => {
                    creates_s.fetch_add(1, Ordering::SeqCst);
                    let _ = ws.send(created());
                    let _ = ws.send(delta(&[1200, -1200, 2400]));
                    let _ = ws.send(transcript_done("Alleluja"));
                    let _ = ws.send(response_done());
                }
                _ => {}
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).len() == 1
    }));
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).len() == 2
    }));
    assert_eq!(
        commits.load(Ordering::SeqCst),
        2,
        "jeden commit na wypowiedź"
    );
    assert_eq!(
        creates.load(Ordering::SeqCst),
        2,
        "jeden response.create na wypowiedź"
    );
    assert!(appends.load(Ordering::SeqCst) >= 2);
    assert_eq!(output_texts(&events), vec!["Alleluja", "Alleluja"]);
    assert_eq!(audio_events(&events).len(), 2);
}

#[test]
fn second_utterance_waits_for_response_done() {
    let commits = Arc::new(AtomicUsize::new(0));
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let (early_tx, early_rx) = mpsc::channel::<()>();
    let commits_s = Arc::clone(&commits);
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        ws.get_mut()
            .set_read_timeout(Some(Duration::from_millis(10)))
            .ok();
        let release_rx = Arc::clone(&release_rx);
        let mut first_created = false;
        let mut second_phase = false;
        loop {
            if !second_phase
                && release_rx
                    .lock()
                    .map(|rx| rx.try_recv().is_ok())
                    .unwrap_or(false)
            {
                let _ = ws.send(response_done());
                second_phase = true;
                continue;
            }
            match ws.read() {
                Ok(Message::Text(text)) => {
                    let Ok(message) = serde_json::from_str::<Value>(&text) else {
                        continue;
                    };
                    match message_type(&message) {
                        "input_audio_buffer.commit" => {
                            let count = commits_s.fetch_add(1, Ordering::SeqCst) + 1;
                            if !second_phase && count > 1 {
                                let _ = early_tx.send(());
                            }
                        }
                        "response.create" => {
                            if !second_phase {
                                if first_created {
                                    let _ = early_tx.send(());
                                } else {
                                    first_created = true;
                                    let _ = ws.send(created());
                                    let _ = ws.send(delta(&[500, -500]));
                                    let _ = ws.send(transcript_done("pierwszy"));
                                }
                            } else {
                                let _ = ws.send(created());
                                let _ = ws.send(delta(&[700, -700]));
                                let _ = ws.send(transcript_done("drugi"));
                                let _ = ws.send(response_done());
                            }
                        }
                        _ => {}
                    }
                }
                Ok(_) => {}
                Err(tungstenite::Error::Io(err))
                    if matches!(
                        err.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) => {}
                Err(_) => break,
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "pierwszy")
    }));
    push_utterance(&mut translator, 2);
    assert!(
        early_rx.recv_timeout(Duration::from_millis(250)).is_err(),
        "druga wypowiedź nie może zostać wysłana przed response.done"
    );
    let _ = release_tx.send(());
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "drugi")
    }));
    assert!(
        early_rx.try_recv().is_err(),
        "serwer nie może zobaczyć commita ani response.create przed response.done"
    );
    assert_eq!(commits.load(Ordering::SeqCst), 2);
    assert_eq!(output_texts(&events), vec!["pierwszy", "drugi"]);
    assert_eq!(audio_events(&events).len(), 2);
}

#[test]
fn delayed_response_created_resends_once_on_new_session_in_order() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0usize;
        if index == 0 {
            // Gdyby klient ponowił `response.create` na tej samej sesji, serwer by odpowiedział.
            ws.get_mut()
                .set_read_timeout(Some(Duration::from_millis(10)))
                .ok();
            let deadline = Instant::now() + Duration::from_millis(600);
            while Instant::now() < deadline {
                match ws.read() {
                    Ok(Message::Text(text)) => {
                        let Ok(message) = serde_json::from_str::<Value>(&text) else {
                            continue;
                        };
                        let kind = match message_type(&message) {
                            "input_audio_buffer.commit" => "commit",
                            "response.create" => "create",
                            _ => continue,
                        };
                        if let Ok(mut entries) = log_s.lock() {
                            entries.push((index, kind));
                        }
                        if kind == "create" {
                            creates += 1;
                            if creates >= 2 {
                                let _ = ws.send(created_id("dup"));
                                let _ = ws.send(delta_id("dup", &[999]));
                                let _ = ws.send(transcript_done_id("dup", "duplikat"));
                                let _ = ws.send(response_done_id("dup"));
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(tungstenite::Error::Io(err))
                        if matches!(
                            err.kind(),
                            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                        ) => {}
                    Err(_) => break,
                }
            }
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                creates += 1;
                let id = format!("r-{index}-{creates}");
                let text = format!("p{creates}");
                let _ = ws.send(created_id(&id));
                let _ = ws.send(delta_id(&id, &[100]));
                let _ = ws.send(transcript_done_id(&id, &text));
                let _ = ws.send(response_done_id(&id));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_start_timeout = Duration::from_millis(120);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(
        collect_until(&mut translator, &mut events, |ev| {
            output_texts(ev).iter().any(|text| text == "p1")
        }),
        "brak p1: {:?}; log: {:?}",
        output_texts(&events),
        log_entry(&log)
    );
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "p2")
    }));
    assert_eq!(output_texts(&events), vec!["p1", "p2"]);
    let entries = log_entry(&log);
    let count = |index: usize, kind: &str| {
        entries
            .iter()
            .filter(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
            .count()
    };
    assert_eq!(count(0, "commit"), 1);
    assert_eq!(
        count(0, "create"),
        1,
        "bez ponawiania create na tej samej sesji"
    );
    assert_eq!(count(1, "commit"), 2);
    assert_eq!(count(1, "create"), 2);
    assert_eq!(audio_events(&events).len(), 2);
    assert!(!unavailable(&events).is_empty());
}

#[test]
fn unanswered_response_created_drops_after_one_resend_and_backs_off() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let accepts = Arc::new(Mutex::new(Vec::new()));
    let accepts_s = Arc::clone(&accepts);
    let addr = serve(move |index, stream| {
        if let Ok(mut times) = accepts_s.lock() {
            times.push((index, Instant::now()));
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0usize;
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                creates += 1;
                if index >= 2 {
                    let id = format!("r{index}-{creates}");
                    let _ = ws.send(created_id(&id));
                    let _ = ws.send(delta_id(&id, &[900]));
                    let _ = ws.send(transcript_done_id(&id, "drugi"));
                    let _ = ws.send(response_done_id(&id));
                }
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_start_timeout = Duration::from_millis(80);
    config.knobs.retry_min = Duration::from_millis(300);
    config.knobs.retry_max = Duration::from_millis(900);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    let deadline = Instant::now() + WAIT;
    while translator.dropped_input_ms() == 0 && Instant::now() < deadline {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        translator.dropped_input_ms() > 0,
        "segment po drugim braku response.created ma być policzony jako utracony"
    );
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "drugi")
    }));
    assert_eq!(output_texts(&events), vec!["drugi"]);
    let entries = log_entry(&log);
    let count = |index: usize, kind: &str| {
        entries
            .iter()
            .filter(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
            .count()
    };
    assert_eq!(count(0, "commit"), 1);
    assert_eq!(count(0, "create"), 1);
    assert_eq!(count(1, "commit"), 1, "segment wysłany ponownie raz");
    assert_eq!(count(1, "create"), 1);
    assert_eq!(count(2, "commit"), 1);
    assert_eq!(count(2, "create"), 1);
    let times = accepts
        .lock()
        .map(|times| times.clone())
        .unwrap_or_default();
    assert!(times.len() >= 3, "brak trzeciego połączenia: {times:?}");
    let first_gap = times[1].1.duration_since(times[0].1);
    let second_gap = times[2].1.duration_since(times[1].1);
    assert!(
        first_gap < Duration::from_millis(250),
        "pierwsze połączenie ma być od razu: {first_gap:?}"
    );
    assert!(
        second_gap >= Duration::from_millis(220),
        "po utracie ponowionego segmentu ma być rosnący odstęp: {second_gap:?}"
    );
}

#[test]
fn renewal_keeps_all_utterances_exactly_once() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let (accept_tx, accept_rx) = mpsc::channel::<(usize, &'static str)>();
    let log_s = Arc::clone(&log);
    let addr = serve(move |index, stream| {
        if let Ok(mut entries) = log_s.lock() {
            entries.push((index, "accept"));
        }
        let _ = accept_tx.send((index, "accept"));
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                let _ = ws.send(created());
                let _ = ws.send(delta(&[(index as i16 + 1) * 100]));
                let _ = ws.send(transcript_done(&format!("odp{index}")));
                let _ = ws.send(response_done());
            }
        }
        if let Ok(mut entries) = log_s.lock() {
            entries.push((index, "close"));
        }
    });
    let mut config = local_config(addr);
    config.knobs.session_limit = Duration::from_millis(150);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "odp0")
    }));
    // Czekamy na drugie połączenie (odnowienie) przed drugą wypowiedzią.
    let deadline = Instant::now() + WAIT;
    let mut second_accepted = false;
    while !second_accepted && Instant::now() < deadline {
        match accept_rx.recv_timeout(Duration::from_millis(50)) {
            Ok((1, _)) => second_accepted = true,
            Ok(_) => {}
            Err(mpsc::RecvTimeoutError::Timeout) => {
                events.extend(translator.poll());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    assert!(second_accepted, "klient ma otworzyć nową sesję po limicie");
    // Czekamy na zamknięcie starej sesji, żeby sprawdzić kolejność accept1 < close0.
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline
        && !log_entry(&log)
            .iter()
            .any(|(index, kind)| *index == 0 && *kind == "close")
    {
        thread::sleep(Duration::from_millis(5));
    }
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "odp1")
    }));
    let entries = log_entry(&log);
    let position = |index: usize, kind: &str| {
        entries
            .iter()
            .position(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
    };
    let accept1 = position(1, "accept").expect("nowa sesja przyjęta");
    let close0 = position(0, "close").expect("stara sesja zamknięta");
    assert!(
        accept1 < close0,
        "nowa sesja łączy się przed zamknięciem starej"
    );
    assert_eq!(output_texts(&events), vec!["odp0", "odp1"]);
    assert_eq!(audio_events(&events).len(), 2);
    for index in [0, 1] {
        let commits = entries
            .iter()
            .filter(|(i, kind)| *i == index && *kind == "commit")
            .count();
        let creates = entries
            .iter()
            .filter(|(i, kind)| *i == index && *kind == "create")
            .count();
        assert_eq!(commits, 1, "sesja {index}: dokładnie jeden commit");
        assert_eq!(creates, 1, "sesja {index}: dokładnie jeden response.create");
    }
    assert_eq!(unavailable(&events).len(), 0);
    assert_eq!(connected_count(&events), 0);
}

#[test]
fn renewal_ready_during_exchange_waits_then_replaces_session() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let (update_seen_tx, update_seen_rx) = mpsc::channel::<()>();
    let (release_updated_tx, release_updated_rx) = mpsc::channel::<()>();
    let release_updated_rx = Arc::new(Mutex::new(release_updated_rx));
    let (seg2_created_tx, seg2_created_rx) = mpsc::channel::<()>();
    let (release_seg2_tx, release_seg2_rx) = mpsc::channel::<()>();
    let release_seg2_rx = Arc::new(Mutex::new(release_seg2_rx));
    let addr = serve(move |index, stream| {
        if let Ok(mut entries) = log_s.lock() {
            entries.push((index, "accept"));
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if index == 0 {
            if read_update_and_confirm(&mut ws).is_none() {
                return;
            }
            let mut creates = 0usize;
            while let Some(message) = next_json(&mut ws) {
                let kind = match message_type(&message) {
                    "input_audio_buffer.commit" => "commit",
                    "response.create" => "create",
                    _ => continue,
                };
                if let Ok(mut entries) = log_s.lock() {
                    entries.push((index, kind));
                }
                if kind == "create" {
                    let n = creates;
                    creates += 1;
                    let id = format!("r0-{n}");
                    let _ = ws.send(created_id(&id));
                    let _ = ws.send(delta_id(&id, &[100]));
                    if n == 0 {
                        let _ = ws.send(transcript_done_id(&id, "s0-1"));
                        let _ = ws.send(response_done_id(&id));
                    } else if n == 1 {
                        let _ = seg2_created_tx.send(());
                        if let Ok(rx) = release_seg2_rx.lock() {
                            let _ = rx.recv_timeout(WAIT);
                        }
                        let _ = ws.send(transcript_done_id(&id, "s0-2"));
                        let _ = ws.send(response_done_id(&id));
                    } else {
                        let _ = ws.send(transcript_done_id(&id, "stara"));
                        let _ = ws.send(response_done_id(&id));
                    }
                }
            }
            return;
        }
        let Some(_update) = next_json(&mut ws) else {
            return;
        };
        let _ = update_seen_tx.send(());
        if let Ok(rx) = release_updated_rx.lock() {
            let _ = rx.recv_timeout(WAIT);
        }
        let _ = ws.send(session_updated());
        let mut creates = 0usize;
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                creates += 1;
                let id = format!("r1-{creates}");
                let text = format!("s1-{creates}");
                let _ = ws.send(created_id(&id));
                let _ = ws.send(delta_id(&id, &[300]));
                let _ = ws.send(transcript_done_id(&id, &text));
                let _ = ws.send(response_done_id(&id));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.session_limit = Duration::from_millis(80);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "s0-1")
    }));
    update_seen_rx
        .recv_timeout(WAIT)
        .expect("klient ma rozpocząć odnawianie sesji");
    // Odnawianie wisi, więc stara sesja dalej tłumaczy kolejne segmenty.
    push_utterance(&mut translator, 2);
    seg2_created_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("drugi segment ma iść na żywej sesji podczas odnawiania");
    let _ = release_updated_tx.send(());
    thread::sleep(Duration::from_millis(120));
    let _ = release_seg2_tx.send(());
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "s0-2")
    }));
    push_utterance(&mut translator, 3);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "s1-1")
    }));
    assert_eq!(output_texts(&events), vec!["s0-1", "s0-2", "s1-1"]);
    let entries = log_entry(&log);
    let count = |index: usize, kind: &str| {
        entries
            .iter()
            .filter(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
            .count()
    };
    assert_eq!(count(0, "commit"), 2, "stara sesja kończy bieżącą wymianę");
    assert_eq!(count(0, "create"), 2);
    assert_eq!(
        count(1, "commit"),
        1,
        "nowa sesja dostaje dopiero trzeci segment"
    );
    assert_eq!(count(1, "create"), 1);
    assert_eq!(audio_events(&events).len(), 3);
    assert!(unavailable(&events).is_empty());
    assert_eq!(translator.dropped_input_ms(), 0);
}

/// `None`: usługa po odrzuceniu treści nie zamyka rozmowy sama.
fn content_filter_drops_segment_and_reconnects_at_once(close_code: Option<u16>) {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if index == 1 {
            let _ = accepted_tx.send(());
        }
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                if index == 0 {
                    let _ = ws.send(server_json(json!({
                        "type": "error",
                        "error": {
                            "code": "content_filter",
                            "message": "tajny tekst kazania"
                        }
                    })));
                    let Some(code) = close_code else {
                        continue;
                    };
                    let _ = ws.close(Some(CloseFrame {
                        code: code.into(),
                        reason: "content filter".into(),
                    }));
                    return;
                }
                let _ = ws.send(created());
                let _ = ws.send(delta(&[555, -555]));
                let _ = ws.send(transcript_done("nastepny"));
                let _ = ws.send(response_done());
            }
        }
    });
    let mut config = local_config(addr);
    // Duży odstęp: ponowienie po filtrze treści nie może czekać na backoff.
    config.knobs.retry_min = Duration::from_secs(5);
    config.knobs.retry_max = Duration::from_secs(5);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    let errors = unavailable(&events);
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!("spodziewano Unavailable: {:?}", errors[0]);
    };
    assert_eq!(
        message,
        "Dostawca modelu zablokował fragment wypowiedzi. Łączę ponownie."
    );
    assert!(!message.contains("tajny"), "{message}");
    let deadline = Instant::now() + WAIT;
    while translator.dropped_input_ms() == 0 && Instant::now() < deadline {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        translator.dropped_input_ms() > 0,
        "segment odrzucony przez filtr ma być policzony jako utracony"
    );
    let started = Instant::now();
    push_utterance(&mut translator, 2);
    accepted_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("klient ma połączyć się od razu bez odstępu");
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "ponowienie czekało na backoff: {:?}",
        started.elapsed()
    );
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "nastepny") && connected_count(ev) == 1
    }));
    let entries = log_entry(&log);
    let count = |index: usize, kind: &str| {
        entries
            .iter()
            .filter(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
            .count()
    };
    assert_eq!(
        count(0, "commit"),
        1,
        "stara sesja dostaje tylko odrzucony segment"
    );
    assert_eq!(count(1, "commit"), 1, "nowa sesja dostaje następny segment");
    assert_eq!(count(1, "create"), 1);
    assert_eq!(output_texts(&events), vec!["nastepny"]);
    assert_eq!(connected_count(&events), 1);
}

#[test]
fn content_filter_then_close_1007_drops_segment_and_reconnects_at_once() {
    content_filter_drops_segment_and_reconnects_at_once(Some(1007));
}

#[test]
fn content_filter_then_close_1011_drops_segment_and_reconnects_at_once() {
    content_filter_drops_segment_and_reconnects_at_once(Some(1011));
}

#[test]
fn content_filter_without_close_reconnects_too() {
    content_filter_drops_segment_and_reconnects_at_once(None);
}

#[test]
fn drop_before_first_delta_resends_once() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                if index == 0 {
                    // Zerwanie po response.created, ale przed pierwszym audio.
                    let _ = ws.send(created());
                    return;
                }
                let _ = ws.send(created());
                let _ = ws.send(delta(&[111, 222]));
                let _ = ws.send(transcript_done("wznowione"));
                let _ = ws.send(response_done());
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "wznowione")
            && connected_count(ev) >= 1
            && !unavailable(ev).is_empty()
    }));
    let entries = log_entry(&log);
    assert_eq!(
        entries.iter().filter(|(_, kind)| *kind == "commit").count(),
        2,
        "segment ma być wysłany ponownie dokładnie raz"
    );
    assert_eq!(
        entries
            .iter()
            .filter(|(index, kind)| *index == 1 && *kind == "commit")
            .count(),
        1,
        "nowa sesja dostaje jeden commit"
    );
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 1);
    let first_unavailable = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::Unavailable(_)))
        .expect("Unavailable");
    let first_connected = events
        .iter()
        .position(|event| matches!(event, TranslateEvent::Connected))
        .expect("Connected");
    assert!(first_unavailable < first_connected);
    assert_eq!(audio_events(&events).len(), 1);
    assert_eq!(translator.dropped_input_ms(), 0);
}

#[test]
fn drop_after_first_delta_does_not_resend() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" {
                if index == 0 {
                    let _ = ws.send(created());
                    let _ = ws.send(delta(&[111, 222]));
                    return;
                }
                let _ = ws.send(created());
                let _ = ws.send(delta(&[333, 444]));
                let _ = ws.send(transcript_done("nowe"));
                let _ = ws.send(response_done());
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        unavailable(ev).len() == 1
    }));
    assert_eq!(audio_events(&events).len(), 1, "pierwsze delta dotarło");
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "nowe") && connected_count(ev) == 1
    }));
    assert_eq!(connected_count(&events), 1);
    let entries = log_entry(&log);
    let connection_one_commits = entries
        .iter()
        .filter(|(index, kind)| *index == 1 && *kind == "commit")
        .count();
    assert_eq!(
        connection_one_commits, 1,
        "stary segment nie może być wysłany ponownie po odebraniu audio"
    );
    assert_eq!(
        entries.iter().filter(|(_, kind)| *kind == "commit").count(),
        2
    );
    assert_eq!(audio_events(&events).len(), 2);
    assert!(translator.dropped_input_ms() > 0);
}

#[test]
fn unauthorized_is_rejected_without_reconnect() {
    let connections = Arc::new(AtomicUsize::new(0));
    let connections_s = Arc::clone(&connections);
    let addr = serve(move |_, stream| {
        connections_s.fetch_add(1, Ordering::SeqCst);
        accept_ws(stream, Some((401, "unauthorized")), discard());
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !rejected(ev).is_empty()
    }));
    let errors = rejected(&events);
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!(
            "spodziewano Unavailable jako błędu odrzucenia: {:?}",
            errors[0]
        );
    };
    assert!(message.contains("OpenRouter"));
    assert_eq!(
        connections.load(Ordering::SeqCst),
        1,
        "brak ponowień po 401"
    );
    assert_eq!(unavailable(&events).len(), 0);
}

#[test]
fn forbidden_realtime_region_is_rejected_with_clear_message() {
    let addr = serve(move |_, stream| {
        accept_ws(
            stream,
            Some((403, "realtime access is not available in this region")),
            discard(),
        );
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !rejected(ev).is_empty()
    }));
    let EngineError::Unavailable(message) = &rejected(&events)[0] else {
        panic!("spodziewano Unavailable jako błędu odrzucenia");
    };
    assert!(message.contains("Realtime"));
    assert!(message.contains("region"));
}

/// Treść odmowy z prawdziwej usługi (2026-12-25): kod 403 i słowo „realtime”, a chodzi o limit.
#[test]
fn low_key_budget_is_a_money_problem_not_a_region_block() {
    let body = r#"{"error":{"message":"Remaining key, guardrail, or workspace budget is insufficient for this realtime session.","code":403}}"#;
    refusal_is_a_money_problem(403, body);
}

#[test]
fn insufficient_balance_is_unavailable_with_polish_message() {
    refusal_is_a_money_problem(402, "Insufficient credits");
}

fn refusal_is_a_money_problem(status: u16, body: &'static str) {
    let connections = Arc::new(AtomicUsize::new(0));
    let connections_s = Arc::clone(&connections);
    let addr = serve(move |_, stream| {
        connections_s.fetch_add(1, Ordering::SeqCst);
        accept_ws(stream, Some((status, body)), discard());
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(30);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    let EngineError::Unavailable(message) = &unavailable(&events)[0] else {
        panic!("spodziewano Unavailable");
    };
    let lower = message.to_lowercase();
    assert!(lower.contains("saldo"), "{message}");
    assert!(lower.contains("limit klucza"), "{message}");
    assert!(lower.contains("openrouter"), "{message}");
    assert!(translator.connect_attempts() >= 1);
    assert!(connections.load(Ordering::SeqCst) >= 1);
}

#[test]
fn silence_sends_no_audio() {
    let (ready_tx, ready_rx) = mpsc::channel();
    let (message_tx, message_rx) = mpsc::channel::<Value>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let _ = ready_tx.send(());
        while let Some(message) = next_json(&mut ws) {
            let _ = message_tx.send(message);
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    ready_rx.recv_timeout(WAIT).expect("sesja gotowa");
    for _ in 0..30 {
        translator.push(&vec![0.0; 1024]);
    }
    assert!(
        message_rx.recv_timeout(Duration::from_millis(300)).is_err(),
        "cisza nie może wysyłać żadnych wiadomości audio"
    );
    assert_eq!(translator.dropped_input_ms(), 0);
    translator.stop();
}

#[test]
fn push_and_poll_never_block_when_server_is_silent() {
    let (update_seen_tx, update_seen_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let Some(_update) = next_json(&mut ws) else {
            return;
        };
        let _ = update_seen_tx.send(());
        // Serwer milczy: nie wysyła session.updated; czeka, aż klient zamknie gniazdo.
        while next_json(&mut ws).is_some() {}
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    update_seen_rx
        .recv_timeout(WAIT)
        .expect("klient wysłał session.update");
    let started = Instant::now();
    let frame = vec![0.01; 1024];
    for _ in 0..200 {
        translator.push(&frame);
    }
    let push_elapsed = started.elapsed();
    assert!(
        push_elapsed < Duration::from_millis(500),
        "push blokował się przez {push_elapsed:?}"
    );
    let poll_started = Instant::now();
    let events = translator.poll();
    let poll_elapsed = poll_started.elapsed();
    assert!(events.is_empty());
    assert!(
        poll_elapsed < Duration::from_millis(500),
        "poll blokował się przez {poll_elapsed:?}"
    );
    translator.stop();
}

#[test]
fn idle_response_is_canceled_and_next_utterance_goes_on() {
    let (cancel_tx, cancel_rx) = mpsc::channel::<()>();
    let commits = Arc::new(AtomicUsize::new(0));
    let commits_s = Arc::clone(&commits);
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut first = true;
        while let Some(message) = next_json(&mut ws) {
            match message_type(&message) {
                "input_audio_buffer.commit" => {
                    commits_s.fetch_add(1, Ordering::SeqCst);
                }
                "response.cancel" => {
                    let _ = cancel_tx.send(());
                }
                "response.create" => {
                    if first {
                        first = false;
                        let _ = ws.send(created());
                        let _ = ws.send(error_event("server_error"));
                    } else {
                        let _ = ws.send(created());
                        let _ = ws.send(delta(&[321, -321]));
                        let _ = ws.send(transcript_done("po"));
                        let _ = ws.send(response_done());
                    }
                }
                _ => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_idle_timeout = Duration::from_millis(120);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    cancel_rx
        .recv_timeout(WAIT)
        .expect("klient ma wysłać response.cancel po bezczynności");
    let deadline = Instant::now() + WAIT;
    while (translator.dropped_input_ms() == 0 || unavailable(&events).is_empty())
        && Instant::now() < deadline
    {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        translator.dropped_input_ms() > 0,
        "anulowany segment ma być policzony jako utracony"
    );
    let errors = unavailable(&events);
    assert_eq!(errors.len(), 1, "{errors:?}");
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!("spodziewano Unavailable: {:?}", errors[0]);
    };
    assert_eq!(
        message,
        "Model nie przetłumaczył fragmentu wypowiedzi. (server_error)"
    );
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po")
    }));
    assert_eq!(commits.load(Ordering::SeqCst), 2);
    assert_eq!(audio_events(&events).len(), 1);
    assert_eq!(unavailable(&events).len(), 1);
}

#[test]
fn queued_segment_older_than_limit_is_dropped_and_counted() {
    let commits = Arc::new(AtomicUsize::new(0));
    let commits_s = Arc::clone(&commits);
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let release_rx = Arc::clone(&release_rx);
        let mut first = true;
        while let Some(message) = next_json(&mut ws) {
            match message_type(&message) {
                "input_audio_buffer.commit" => {
                    commits_s.fetch_add(1, Ordering::SeqCst);
                }
                "response.create" => {
                    if first {
                        first = false;
                        let _ = ws.send(created());
                        let _ = ws.send(delta(&[100]));
                        while release_rx
                            .lock()
                            .map(|rx| rx.try_recv().is_err())
                            .unwrap_or(false)
                        {
                            thread::sleep(Duration::from_millis(5));
                        }
                        let _ = ws.send(response_done());
                    } else {
                        let _ = ws.send(created());
                        let _ = ws.send(delta(&[200]));
                        let _ = ws.send(transcript_done("trzeci"));
                        let _ = ws.send(response_done());
                    }
                }
                _ => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.stale_input = Duration::from_millis(120);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !audio_events(ev).is_empty()
    }));
    push_utterance(&mut translator, 2);
    let deadline = Instant::now() + WAIT;
    while translator.dropped_input_ms() == 0 && Instant::now() < deadline {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(translator.dropped_input_ms() > 0, "stary segment ma wypaść");
    push_utterance(&mut translator, 3);
    let _ = release_tx.send(());
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "trzeci")
    }));
    assert_eq!(commits.load(Ordering::SeqCst), 2);
    assert_eq!(audio_events(&events).len(), 2);
}

fn created_id(id: &str) -> Message {
    server_json(json!({"type": "response.created", "response": {"id": id}}))
}

fn delta_id(id: &str, samples: &[i16]) -> Message {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }
    server_json(json!({
        "type": "response.output_audio.delta",
        "response_id": id,
        "delta": base64_encode(&bytes)
    }))
}

fn transcript_done_id(id: &str, text: &str) -> Message {
    server_json(json!({
        "type": "response.output_audio_transcript.done",
        "response_id": id,
        "transcript": text
    }))
}

fn response_done_id(id: &str) -> Message {
    server_json(json!({
        "type": "response.done",
        "response": {"id": id, "status": "completed"}
    }))
}

fn failed_done(id: &str, details: Value) -> Message {
    server_json(json!({
        "type": "response.done",
        "response": {"id": id, "status": "failed", "status_details": details}
    }))
}

fn error_event(code: &str) -> Message {
    server_json(json!({
        "type": "error",
        "error": {"code": code, "message": "TAJNA-TRESC"}
    }))
}

#[test]
fn late_response_events_are_ignored_by_response_id() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            if creates == 1 {
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(delta_id("r1", &[111]));
                let _ = ws.send(transcript_done_id("r1", "pierwszy"));
                let _ = ws.send(response_done_id("r1"));
            } else {
                // Spóźnione zdarzenia zakończonej odpowiedzi r1 nie mogą trafić do r2.
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(delta_id("r1", &[999, 999]));
                let _ = ws.send(transcript_done_id("r1", "stary"));
                let _ = ws.send(response_done_id("r1"));
                let _ = ws.send(failed_done(
                    "r1",
                    json!({"reason": "server_error", "error": {"code": "server_error"}}),
                ));
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[222, 222]));
                let _ = ws.send(transcript_done_id("r2", "nowy"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "pierwszy")
    }));
    events.clear();
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "nowy")
    }));
    assert_eq!(output_texts(&events), vec!["nowy"]);
    assert_eq!(audio_events(&events).len(), 1);
    assert_eq!(audio_events(&events)[0], vec![222.0 / 32768.0; 2]);
    assert!(unavailable(&events).is_empty());
}

/// Model potrafi dorzucić od siebie „daj mi chwilę”. Usługa oznacza to fazą `commentary`
/// przed dźwiękiem, więc słuchacz nie może tego usłyszeć ani zobaczyć.
#[test]
fn spoken_commentary_of_the_model_never_reaches_listeners() {
    fn item(phase: &str, item_id: &str) -> Message {
        server_json(json!({
            "type": "response.output_item.added",
            "response_id": "r1",
            "item": {"id": item_id, "type": "message", "phase": phase}
        }))
    }
    fn with_item(message: Message, item_id: &str) -> Message {
        let mut value: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
        value["item_id"] = json!(item_id);
        server_json(value)
    }
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            for event in [
                created_id("r1"),
                item("commentary", "i1"),
                with_item(delta_id("r1", &[999]), "i1"),
                with_item(transcript_done_id("r1", "Daj mi chwilę."), "i1"),
                item("final_answer", "i2"),
                with_item(delta_id("r1", &[222]), "i2"),
                with_item(transcript_done_id("r1", "Pokój wam."), "i2"),
                response_done_id("r1"),
            ] {
                let _ = ws.send(event);
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "Pokój wam.")
    }));
    assert_eq!(output_texts(&events), vec!["Pokój wam."]);
    assert_eq!(audio_events(&events), vec![vec![222.0 / 32768.0]]);
}

#[test]
fn unanswered_create_resends_segment_once_on_new_session_with_queue() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let closed0 = Arc::new(AtomicBool::new(false));
    let closed0_s = Arc::clone(&closed0);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0usize;
        while let Some(message) = next_json(&mut ws) {
            let kind = match message_type(&message) {
                "input_audio_buffer.commit" => "commit",
                "response.create" => "create",
                _ => continue,
            };
            if let Ok(mut entries) = log_s.lock() {
                entries.push((index, kind));
            }
            if kind == "create" && index != 0 {
                creates += 1;
                let id = format!("r{index}-{creates}");
                let text = format!("po-{creates}");
                let _ = ws.send(created_id(&id));
                let _ = ws.send(delta_id(&id, &[777]));
                let _ = ws.send(transcript_done_id(&id, &text));
                let _ = ws.send(response_done_id(&id));
            }
        }
        if index == 0 {
            closed0_s.store(true, Ordering::SeqCst);
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_start_timeout = Duration::from_millis(80);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).len() == 2
    }));
    let deadline = Instant::now() + WAIT;
    while !closed0.load(Ordering::SeqCst) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        closed0.load(Ordering::SeqCst),
        "stara sesja ma być zamknięta"
    );
    let entries = log_entry(&log);
    let count = |index: usize, kind: &str| {
        entries
            .iter()
            .filter(|(entry_index, entry_kind)| *entry_index == index && *entry_kind == kind)
            .count()
    };
    assert_eq!(count(0, "create"), 1, "bez ponowień create na starej sesji");
    assert_eq!(count(0, "commit"), 1);
    assert_eq!(count(1, "create"), 2);
    assert_eq!(count(1, "commit"), 2);
    assert_eq!(output_texts(&events), vec!["po-1", "po-2"]);
    assert_eq!(audio_events(&events).len(), 2);
    assert_eq!(translator.dropped_input_ms(), 0);
}

#[test]
fn failed_response_drops_without_audio_and_warns_with_code_then_completed_connects() {
    let connections = Arc::new(AtomicUsize::new(0));
    let connections_s = Arc::clone(&connections);
    let addr = serve(move |_, stream| {
        connections_s.fetch_add(1, Ordering::SeqCst);
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            if creates == 1 {
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(failed_done(
                    "r1",
                    json!({
                        "type": "failed",
                        "reason": "server_error",
                        "error": {"code": "rate_limit_exceeded", "message": "TAJNY-KAZANIE"}
                    }),
                ));
            } else {
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[100]));
                let _ = ws.send(transcript_done_id("r2", "drugi"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    assert!(translator.dropped_input_ms() > 0);
    let dropped_after_first = translator.dropped_input_ms();
    let errors = unavailable(&events);
    assert_eq!(errors.len(), 1);
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!("spodziewano Unavailable: {:?}", errors[0]);
    };
    assert_eq!(
        message,
        "Model nie przetłumaczył fragmentu wypowiedzi. (rate_limit_exceeded)"
    );
    assert!(!message.contains("TAJNY"));
    assert_eq!(
        connections.load(Ordering::SeqCst),
        1,
        "sesja zostaje otwarta"
    );
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "drugi") && connected_count(ev) == 1
    }));
    assert_eq!(translator.dropped_input_ms(), dropped_after_first);
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 1);
    assert_eq!(audio_events(&events).len(), 1);
}

#[test]
fn failed_response_sanitises_reason_and_counts_segment_with_audio() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            match creates {
                1 => {
                    let _ = ws.send(created_id("r1"));
                    let _ = ws.send(failed_done(
                        "r1",
                        json!({"type": "failed", "reason": "max_output_tokens", "error": {"message": "TAJNY1"}}),
                    ));
                }
                2 => {
                    let _ = ws.send(created_id("r2"));
                    let _ = ws.send(delta_id("r2", &[333]));
                    let _ = ws.send(failed_done(
                        "r2",
                        json!({"reason": "Zły powod!!", "error": {"message": "TAJNY2"}}),
                    ));
                }
                _ => {
                    let _ = ws.send(created_id("r3"));
                    let _ = ws.send(delta_id("r3", &[444]));
                    let _ = ws.send(transcript_done_id("r3", "trzeci"));
                    let _ = ws.send(response_done_id("r3"));
                }
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    assert!(translator.dropped_input_ms() > 0);
    let dropped_after_first = translator.dropped_input_ms();
    let EngineError::Unavailable(first) = &unavailable(&events)[0] else {
        panic!("spodziewano Unavailable");
    };
    assert_eq!(
        first,
        "Model nie przetłumaczył fragmentu wypowiedzi. (max_output_tokens)"
    );
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        unavailable(ev).len() == 2 && !audio_events(ev).is_empty()
    }));
    assert!(
        translator.dropped_input_ms() > dropped_after_first,
        "segment z częściowym audio ma być policzony jako utracony"
    );
    let dropped_after_second = translator.dropped_input_ms();
    let errors = unavailable(&events);
    let EngineError::Unavailable(second) = &errors[1] else {
        panic!("spodziewano Unavailable");
    };
    assert_eq!(second, "Model nie przetłumaczył fragmentu wypowiedzi.");
    assert!(!second.contains("TAJNY"));
    assert_eq!(audio_events(&events).len(), 1);
    push_utterance(&mut translator, 3);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "trzeci") && connected_count(ev) == 1
    }));
    assert_eq!(translator.dropped_input_ms(), dropped_after_second);
    assert_eq!(unavailable(&events).len(), 2);
    assert_eq!(connected_count(&events), 1);
    assert_eq!(audio_events(&events).len(), 2);
}

#[test]
fn failed_response_with_content_filter_follows_content_filter_path() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 1 {
            let _ = accepted_tx.send(());
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            if index == 0 && creates == 1 {
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(failed_done(
                    "r1",
                    json!({
                        "type": "failed",
                        "reason": "content_filter",
                        "error": {"code": "other_code", "message": "tajne"}
                    }),
                ));
            } else {
                let id = format!("r2-{index}-{creates}");
                let _ = ws.send(created_id(&id));
                let _ = ws.send(delta_id(&id, &[555, -555]));
                let _ = ws.send(transcript_done_id(&id, "po-filtrze"));
                let _ = ws.send(response_done_id(&id));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_secs(5);
    config.knobs.retry_max = Duration::from_secs(5);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    assert!(translator.dropped_input_ms() > 0);
    let EngineError::Unavailable(message) = &unavailable(&events)[0] else {
        panic!("spodziewano Unavailable");
    };
    assert_eq!(
        message,
        "Dostawca modelu zablokował fragment wypowiedzi. Łączę ponownie."
    );
    assert!(!message.contains("tajne"));
    accepted_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("po filtrze treści reconnect ma być natychmiastowy");
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po-filtrze") && connected_count(ev) == 1
    }));
    assert_eq!(output_texts(&events), vec!["po-filtrze"]);
    assert_eq!(unavailable(&events).len(), 1);
}

#[test]
fn cancelled_discarded_exchange_is_withdrawn_without_count_or_warning() {
    let (created_tx, created_rx) = mpsc::channel::<()>();
    let (trigger_tx, trigger_rx) = mpsc::channel::<()>();
    let trigger_rx = Arc::new(Mutex::new(trigger_rx));
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            if creates == 1 {
                let _ = ws.send(created_id("r1"));
                let _ = created_tx.send(());
                if let Ok(rx) = trigger_rx.lock() {
                    let _ = rx.recv_timeout(WAIT);
                }
                let _ = ws.send(server_json(json!({
                    "type": "response.done",
                    "response": {"id": "r1", "status": "cancelled"}
                })));
            } else {
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[444]));
                let _ = ws.send(transcript_done_id("r2", "po"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    created_rx.recv_timeout(WAIT).expect("created poszło");
    translator.discard_pending();
    thread::sleep(Duration::from_millis(80));
    let _ = trigger_tx.send(());
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po")
    }));
    assert_eq!(translator.dropped_input_ms(), 0);
    assert!(unavailable(&events).is_empty());
    assert_eq!(output_texts(&events), vec!["po"]);
}

#[test]
fn accepted_then_closed_session_backs_off_and_warns_once() {
    let (accept_tx, accept_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |_, stream| {
        let _ = accept_tx.send(Instant::now());
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = read_update_and_confirm(&mut ws);
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(60);
    config.knobs.retry_max = Duration::from_millis(150);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut times = Vec::new();
    let mut events = Vec::new();
    let deadline = Instant::now() + WAIT;
    while times.len() < 4 && Instant::now() < deadline {
        events.extend(translator.poll());
        match accept_rx.recv_timeout(Duration::from_millis(20)) {
            Ok(time) => times.push(time),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    assert_eq!(times.len(), 4, "brak kolejnych prób połączenia");
    let gap = |index: usize| times[index + 1].duration_since(times[index]);
    assert!(
        gap(0) >= Duration::from_millis(45),
        "pierwszy odstęp {:?}",
        gap(0)
    );
    assert!(
        gap(1) >= Duration::from_millis(100),
        "drugi odstęp {:?}",
        gap(1)
    );
    assert!(
        gap(2) >= Duration::from_millis(125),
        "trzeci odstęp {:?}",
        gap(2)
    );
    thread::sleep(Duration::from_millis(30));
    events.extend(translator.poll());
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 0);
}

#[test]
fn connected_after_outage_waits_for_completed_response_not_session_ready() {
    let (ready_tx, ready_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 0 {
            return;
        }
        let _ = ready_tx.send(());
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            let _ = ws.send(created_id("r2"));
            let _ = ws.send(delta_id("r2", &[100]));
            let _ = ws.send(transcript_done_id("r2", "po"));
            let _ = ws.send(response_done_id("r2"));
        }
    });
    let mut config = local_config(addr);
    config.knobs.connected_idle = Duration::from_secs(10);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        unavailable(ev).len() == 1
    }));
    ready_rx.recv_timeout(WAIT).expect("nowa sesja gotowa");
    thread::sleep(Duration::from_millis(120));
    events.extend(translator.poll());
    assert_eq!(
        connected_count(&events),
        0,
        "Connected nie może wyjść przy samym otwarciu sesji"
    );
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po") && connected_count(ev) == 1
    }));
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 1);
}

#[test]
fn connected_after_outage_on_idle_open_session() {
    let (ready_tx, ready_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 0 {
            return;
        }
        let _ = ready_tx.send(());
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.connected_idle = Duration::from_millis(180);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        unavailable(ev).len() == 1
    }));
    ready_rx.recv_timeout(WAIT).expect("nowa sesja gotowa");
    let ready = Instant::now();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        connected_count(ev) == 1
    }));
    assert!(
        ready.elapsed() >= Duration::from_millis(120),
        "Connected za wcześnie: {:?}",
        ready.elapsed()
    );
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 1);
}

#[test]
fn completed_response_resets_attempts_before_next_disconnect() {
    let (accept_tx, accept_rx) = mpsc::channel::<Instant>();
    let (accepted3_tx, accepted3_rx) = mpsc::channel::<()>();
    let accepted3_tx = Arc::new(Mutex::new(accepted3_tx));
    let addr = serve(move |index, stream| {
        let _ = accept_tx.send(Instant::now());
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index < 2 {
            return;
        }
        if index == 2 {
            if let Ok(tx) = accepted3_tx.lock() {
                let _ = tx.send(());
            }
            while let Some(message) = next_json(&mut ws) {
                if message_type(&message) == "response.create" {
                    let _ = ws.send(created_id("r3"));
                    let _ = ws.send(delta_id("r3", &[100]));
                    let _ = ws.send(transcript_done_id("r3", "reset"));
                    let _ = ws.send(response_done_id("r3"));
                    thread::sleep(Duration::from_millis(20));
                    return;
                }
            }
            return;
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    // Bez wyzerowania trzecia przerwa trwa co najmniej 1,2 s, po wyzerowaniu ok. 0,4 s.
    // Duży odstęp, bo wolna maszyna dokłada setki milisekund.
    config.knobs.retry_min = Duration::from_millis(400);
    config.knobs.retry_max = Duration::from_millis(3200);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut times = Vec::new();
    let mut events = Vec::new();
    let deadline = Instant::now() + WAIT;
    let mut pushed = false;
    while times.len() < 4 && Instant::now() < deadline {
        events.extend(translator.poll());
        match accept_rx.recv_timeout(Duration::from_millis(20)) {
            Ok(time) => {
                times.push(time);
                if times.len() == 3 {
                    accepted3_rx.recv_timeout(WAIT).expect("trzecie połączenie");
                    push_utterance(&mut translator, 1);
                    pushed = true;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    assert!(pushed);
    assert_eq!(times.len(), 4, "brak czwartej próby");
    events.extend(translator.poll());
    let gap = |index: usize| times[index + 1].duration_since(times[index]);
    assert!(
        gap(0) >= Duration::from_millis(300),
        "pierwszy {:?}",
        gap(0)
    );
    assert!(gap(1) >= Duration::from_millis(600), "drugi {:?}", gap(1));
    assert!(
        gap(2) < Duration::from_millis(1100),
        "po completed {:?}",
        gap(2)
    );
    assert!(output_texts(&events).iter().any(|text| text == "reset"));
}

#[test]
fn repeated_content_filter_before_completed_uses_growing_delay() {
    let (accept_tx, accept_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |index, stream| {
        let _ = accept_tx.send(Instant::now());
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            if index < 2 {
                let _ = ws.send(error_event("content_filter"));
            } else {
                let id = format!("r{index}");
                let _ = ws.send(created_id(&id));
                let _ = ws.send(delta_id(&id, &[100]));
                let _ = ws.send(transcript_done_id(&id, "koniec"));
                let _ = ws.send(response_done_id(&id));
            }
        }
    });
    let mut config = local_config(addr);
    // Samo połączenie na wolnym Macu w CI trwa ok. 100 ms, więc przerwa musi być dużo dłuższa.
    config.knobs.retry_min = Duration::from_millis(1_200);
    config.knobs.retry_max = Duration::from_millis(5_000);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    let mut times = Vec::new();
    push_utterance(&mut translator, 1);
    let deadline = Instant::now() + WAIT;
    while times.len() < 2 && Instant::now() < deadline {
        events.extend(translator.poll());
        if let Ok(time) = accept_rx.recv_timeout(Duration::from_millis(20)) {
            times.push(time);
        }
    }
    assert_eq!(times.len(), 2, "brak reconnectu po pierwszym filtrze");
    push_utterance(&mut translator, 2);
    while times.len() < 3 && Instant::now() < deadline {
        events.extend(translator.poll());
        if let Ok(time) = accept_rx.recv_timeout(Duration::from_millis(20)) {
            times.push(time);
        }
    }
    assert_eq!(times.len(), 3, "brak reconnectu po drugim filtrze");
    let first = times[1].duration_since(times[0]);
    let second = times[2].duration_since(times[1]);
    assert!(
        first < Duration::from_millis(900),
        "pierwszy filtr {:?}",
        first
    );
    assert!(
        second >= Duration::from_millis(900),
        "drugi filtr ma czekać na backoff: {:?}",
        second
    );
}

#[test]
fn renewal_permanent_failure_keeps_live_session_and_retries() {
    let (renewal_tx, renewal_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |index, stream| {
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            if read_update_and_confirm(&mut ws).is_none() {
                return;
            }
            while let Some(message) = next_json(&mut ws) {
                if message_type(&message) != "response.create" {
                    continue;
                }
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(delta_id("r1", &[100]));
                let _ = ws.send(transcript_done_id("r1", "zywy"));
                let _ = ws.send(response_done_id("r1"));
            }
        } else {
            let _ = renewal_tx.send(Instant::now());
            accept_ws(stream, Some((401, "unauthorized")), discard());
        }
    });
    let mut config = local_config(addr);
    config.knobs.session_limit = Duration::from_millis(120);
    config.knobs.retry_min = Duration::from_millis(50);
    config.knobs.retry_max = Duration::from_millis(300);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut times = Vec::new();
    let mut events = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(2);
    while times.len() < 3 && Instant::now() < deadline {
        events.extend(translator.poll());
        if let Ok(time) = renewal_rx.recv_timeout(Duration::from_millis(20)) {
            times.push(time);
        }
    }
    assert_eq!(times.len(), 3, "odnowienie ma być ponawiane");
    let gap1 = times[1].duration_since(times[0]);
    let gap2 = times[2].duration_since(times[1]);
    assert!(gap1 >= Duration::from_millis(40), "pierwszy {:?}", gap1);
    assert!(gap2 >= Duration::from_millis(80), "drugi {:?}", gap2);
    assert!(rejected(&events).is_empty(), "żywa sesja nie może paść");
    assert!(
        unavailable(&events).is_empty(),
        "brak powiadomień o przerwie"
    );
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "zywy")
    }));
    assert!(rejected(&events).is_empty());
    assert!(unavailable(&events).is_empty());
}

#[test]
fn key_ok_persists_across_disconnect_and_is_passed_to_connect_session() {
    let connections = Arc::new(AtomicUsize::new(0));
    let connections_s = Arc::clone(&connections);
    let (ready_tx, ready_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        connections_s.fetch_add(1, Ordering::SeqCst);
        match index {
            0 => {
                let Some(mut ws) = accept_ws(stream, None, discard()) else {
                    return;
                };
                read_update_and_confirm(&mut ws);
            }
            1 => {
                let Some(mut ws) = accept_ws(stream, None, discard()) else {
                    return;
                };
                if next_json(&mut ws).is_none() {
                    return;
                }
                let _ = ws.close(Some(CloseFrame {
                    code: 1008.into(),
                    reason: "unsupported model".into(),
                }));
            }
            _ => {
                let Some(mut ws) = accept_ws(stream, None, discard()) else {
                    return;
                };
                if read_update_and_confirm(&mut ws).is_none() {
                    return;
                }
                if index == 2 {
                    let _ = ready_tx.send(());
                }
                while let Some(message) = next_json(&mut ws) {
                    if message_type(&message) != "response.create" {
                        continue;
                    }
                    let _ = ws.send(created_id("r3"));
                    let _ = ws.send(delta_id("r3", &[100]));
                    let _ = ws.send(transcript_done_id("r3", "po-awarii"));
                    let _ = ws.send(response_done_id("r3"));
                }
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    ready_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("po rozłączeniu klient ma połączyć się ponownie");
    assert!(rejected(&events).is_empty());
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po-awarii")
    }));
    assert!(rejected(&events).is_empty());
    assert!(connections.load(Ordering::SeqCst) >= 3);
}

#[test]
fn discarded_uncreated_exchange_resets_without_create_or_count() {
    let (create_tx, create_rx) = mpsc::channel::<()>();
    let (reconnect_tx, reconnect_rx) = mpsc::channel::<()>();
    let creates0 = Arc::new(AtomicUsize::new(0));
    let creates0_s = Arc::clone(&creates0);
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 1 {
            let _ = reconnect_tx.send(());
        }
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            if index == 0 {
                if creates0_s.fetch_add(1, Ordering::SeqCst) == 0 {
                    let _ = create_tx.send(());
                }
            } else {
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[100]));
                let _ = ws.send(transcript_done_id("r2", "po-pauzie"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_start_timeout = Duration::from_millis(100);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    create_rx.recv_timeout(WAIT).expect("pierwszy create");
    translator.discard_pending();
    assert!(
        reconnect_rx.recv_timeout(Duration::from_secs(1)).is_ok(),
        "po porzuceniu sesja ma zostać otwarta od nowa"
    );
    assert_eq!(creates0.load(Ordering::SeqCst), 1, "bez ponownego create");
    assert_eq!(translator.dropped_input_ms(), 0);
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po-pauzie")
    }));
    assert_eq!(translator.dropped_input_ms(), 0);
    assert_eq!(creates0.load(Ordering::SeqCst), 1);
}

#[test]
fn outage_notifies_again_only_when_message_changes() {
    let connections = Arc::new(AtomicUsize::new(0));
    let connections_s = Arc::clone(&connections);
    let addr = serve(move |index, stream| {
        connections_s.fetch_add(1, Ordering::SeqCst);
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            read_update_and_confirm(&mut ws);
        } else {
            accept_ws(stream, Some((402, "Insufficient credits")), discard());
        }
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(30);
    config.knobs.retry_max = Duration::from_millis(100);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(2);
    while (connections.load(Ordering::SeqCst) < 3 || unavailable(&events).len() < 2)
        && Instant::now() < deadline
    {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    thread::sleep(Duration::from_millis(40));
    events.extend(translator.poll());
    let errors = unavailable(&events);
    assert_eq!(errors.len(), 2, "{:?}", errors);
    let (EngineError::Unavailable(first), EngineError::Unavailable(second)) =
        (&errors[0], &errors[1])
    else {
        panic!("spodziewano Unavailable");
    };
    assert!(first.contains("przerwane"), "{first}");
    assert!(second.to_lowercase().contains("saldo"), "{second}");
    assert_ne!(first, second);
}

#[test]
fn renewal_hanging_does_not_delay_segments_on_live_session() {
    let log = Arc::new(Mutex::new(Vec::<(usize, &'static str)>::new()));
    let log_s = Arc::clone(&log);
    let (update_seen_tx, update_seen_rx) = mpsc::channel::<()>();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let release_rx = Arc::new(Mutex::new(release_rx));
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if index == 0 {
            if read_update_and_confirm(&mut ws).is_none() {
                return;
            }
            let mut creates = 0usize;
            while let Some(message) = next_json(&mut ws) {
                let kind = match message_type(&message) {
                    "input_audio_buffer.commit" => "commit",
                    "response.create" => "create",
                    _ => continue,
                };
                if let Ok(mut entries) = log_s.lock() {
                    entries.push((index, kind));
                }
                if kind == "create" {
                    creates += 1;
                    let id = format!("r0-{creates}");
                    let text = format!("s{creates}");
                    let _ = ws.send(created_id(&id));
                    let _ = ws.send(delta_id(&id, &[100]));
                    let _ = ws.send(transcript_done_id(&id, &text));
                    let _ = ws.send(response_done_id(&id));
                }
            }
            return;
        }
        let Some(_update) = next_json(&mut ws) else {
            return;
        };
        let _ = update_seen_tx.send(());
        if let Ok(rx) = release_rx.lock() {
            let _ = rx.recv_timeout(WAIT);
        }
        // Nie potwierdzamy session.update: odnawianie czeka do connect_timeout.
    });
    let mut config = local_config(addr);
    config.knobs.session_limit = Duration::from_millis(80);
    config.knobs.connect_timeout = Duration::from_secs(2);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "s1")
    }));
    update_seen_rx
        .recv_timeout(WAIT)
        .expect("klient ma rozpocząć odnawianie, które wisi");
    let started = Instant::now();
    for seed in 2..=4 {
        push_utterance(&mut translator, seed);
    }
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).len() == 4
    }));
    let elapsed = started.elapsed();
    assert!(
        elapsed < Duration::from_millis(900),
        "segmenty czekały na odnawianie: {elapsed:?}"
    );
    assert_eq!(output_texts(&events), vec!["s1", "s2", "s3", "s4"]);
    assert_eq!(audio_events(&events).len(), 4);
    assert!(
        unavailable(&events).is_empty(),
        "{:?}",
        unavailable(&events)
    );
    assert_eq!(translator.dropped_input_ms(), 0);
    let entries = log_entry(&log);
    assert_eq!(
        entries
            .iter()
            .filter(|(index, kind)| *index == 0 && *kind == "commit")
            .count(),
        4
    );
    assert_eq!(
        entries
            .iter()
            .filter(|(index, kind)| *index == 0 && *kind == "create")
            .count(),
        4
    );
    let _ = release_tx.send(());
}

#[test]
fn renewal_failures_do_not_inflate_outage_backoff() {
    let (accept_tx, accept_rx) = mpsc::channel::<(usize, Instant)>();
    let (close_tx, close_rx) = mpsc::channel::<()>();
    let close_rx = Arc::new(Mutex::new(close_rx));
    let (closed_tx, closed_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |index, stream| {
        let _ = accept_tx.send((index, Instant::now()));
        if index == 0 {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            if read_update_and_confirm(&mut ws).is_none() {
                return;
            }
            ws.get_mut()
                .set_read_timeout(Some(Duration::from_millis(10)))
                .ok();
            let deadline = Instant::now() + WAIT;
            loop {
                if Instant::now() >= deadline {
                    break;
                }
                if close_rx
                    .lock()
                    .map(|rx| rx.try_recv().is_ok())
                    .unwrap_or(false)
                {
                    break;
                }
                match ws.read() {
                    Ok(Message::Text(text)) => {
                        let Ok(message) = serde_json::from_str::<Value>(&text) else {
                            continue;
                        };
                        if message_type(&message) == "response.create" {
                            let _ = ws.send(created_id("r0"));
                            let _ = ws.send(delta_id("r0", &[100]));
                            let _ = ws.send(transcript_done_id("r0", "zywy"));
                            let _ = ws.send(response_done_id("r0"));
                        }
                    }
                    Ok(_) => {}
                    Err(tungstenite::Error::Io(err))
                        if matches!(
                            err.kind(),
                            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                        ) => {}
                    Err(_) => break,
                }
            }
            drop(ws);
            let _ = closed_tx.send(Instant::now());
            return;
        }
        accept_ws(stream, Some((402, "Insufficient credits")), discard());
    });
    let mut config = local_config(addr);
    config.knobs.session_limit = Duration::from_millis(60);
    config.knobs.retry_min = Duration::from_millis(30);
    config.knobs.retry_max = Duration::from_millis(350);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "zywy")
    }));
    let mut renewals = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(3);
    while renewals.len() < 5 && Instant::now() < deadline {
        events.extend(translator.poll());
        match accept_rx.recv_timeout(Duration::from_millis(20)) {
            Ok((index, time)) if index > 0 => renewals.push(time),
            Ok(_) => {}
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    assert_eq!(renewals.len(), 5, "brak pięciu odrzuconych odnowień");
    assert!(
        unavailable(&events).is_empty(),
        "odmowa odnowienia nie może pokazywać błędu: {:?}",
        unavailable(&events)
    );
    assert!(rejected(&events).is_empty());
    thread::sleep(Duration::from_millis(60));
    events.extend(translator.poll());
    assert!(
        unavailable(&events).is_empty(),
        "żywa sesja ma działać bez ostrzeżeń: {:?}",
        unavailable(&events)
    );
    let _ = close_tx.send(());
    let closed_at = closed_rx.recv_timeout(WAIT).expect("żywa sesja zamknięta");
    let mut first_after_close = None;
    let deadline = Instant::now() + Duration::from_secs(2);
    while first_after_close.is_none() && Instant::now() < deadline {
        events.extend(translator.poll());
        match accept_rx.recv_timeout(Duration::from_millis(20)) {
            Ok((index, time)) => {
                if index > 0 && time.duration_since(closed_at) > Duration::from_millis(1) {
                    first_after_close = Some(time);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    let reconnect = first_after_close.expect("brak pierwszego reconnectu po zamknięciu");
    let gap = reconnect.duration_since(closed_at);
    assert!(
        gap >= Duration::from_millis(15),
        "reconnect za wcześnie: {gap:?}"
    );
    assert!(
        gap < Duration::from_millis(180),
        "reconnect użył kary retry_max: {gap:?}"
    );
}

#[test]
fn completed_without_audio_is_dropped_without_connected() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            match creates {
                1 => {
                    let _ = ws.send(created_id("r1"));
                    let _ = ws.send(failed_done(
                        "r1",
                        json!({"reason": "server_error", "error": {"code": "server_error"}}),
                    ));
                }
                2 => {
                    let _ = ws.send(created_id("r2"));
                    let _ = ws.send(response_done_id("r2"));
                }
                _ => {
                    let _ = ws.send(created_id("r3"));
                    let _ = ws.send(delta_id("r3", &[123]));
                    let _ = ws.send(transcript_done_id("r3", "ok"));
                    let _ = ws.send(response_done_id("r3"));
                }
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    assert!(translator.dropped_input_ms() > 0);
    let dropped_after_first = translator.dropped_input_ms();
    push_utterance(&mut translator, 2);
    let deadline = Instant::now() + Duration::from_secs(1);
    while translator.dropped_input_ms() <= dropped_after_first && Instant::now() < deadline {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    events.extend(translator.poll());
    assert!(
        translator.dropped_input_ms() > dropped_after_first,
        "completed bez audio ma być policzony jako utracony"
    );
    let dropped_after_second = translator.dropped_input_ms();
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(
        connected_count(&events),
        0,
        "completed bez audio nie może dać Connected"
    );
    push_utterance(&mut translator, 3);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "ok") && connected_count(ev) == 1
    }));
    assert_eq!(translator.dropped_input_ms(), dropped_after_second);
    assert_eq!(output_texts(&events), vec!["ok"]);
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(connected_count(&events), 1);
}

#[test]
fn idle_cancel_after_audio_counts_dropped_and_warns() {
    let (cancel_tx, cancel_rx) = mpsc::channel::<()>();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut first = true;
        while let Some(message) = next_json(&mut ws) {
            match message_type(&message) {
                "response.cancel" => {
                    let _ = cancel_tx.send(());
                }
                "response.create" => {
                    if first {
                        first = false;
                        let _ = ws.send(created_id("r1"));
                        let _ = ws.send(delta_id("r1", &[111, 222]));
                    } else {
                        let _ = ws.send(created_id("r2"));
                        let _ = ws.send(delta_id("r2", &[333]));
                        let _ = ws.send(transcript_done_id("r2", "po"));
                        let _ = ws.send(response_done_id("r2"));
                    }
                }
                _ => {}
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.response_idle_timeout = Duration::from_millis(120);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    cancel_rx
        .recv_timeout(WAIT)
        .expect("klient ma wysłać response.cancel po bezczynności");
    let deadline = Instant::now() + Duration::from_secs(1);
    while (translator.dropped_input_ms() == 0 || unavailable(&events).is_empty())
        && Instant::now() < deadline
    {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    assert!(
        translator.dropped_input_ms() > 0,
        "segment z częściowym audio ma być policzony jako utracony"
    );
    let errors = unavailable(&events);
    assert_eq!(errors.len(), 1, "{errors:?}");
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!("spodziewano Unavailable: {:?}", errors[0]);
    };
    assert_eq!(message, "Model nie przetłumaczył fragmentu wypowiedzi.");
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po")
    }));
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(audio_events(&events).len(), 2);
}

#[test]
fn content_filter_after_audio_counts_dropped_and_reconnects() {
    let (accepted_tx, accepted_rx) = mpsc::channel::<()>();
    let addr = serve(move |index, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 1 {
            let _ = accepted_tx.send(());
        }
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            if index == 0 {
                let _ = ws.send(created_id("r1"));
                let _ = ws.send(delta_id("r1", &[100]));
                let _ = ws.send(error_event("content_filter"));
            } else {
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[200]));
                let _ = ws.send(transcript_done_id("r2", "po-filtrze"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_secs(5);
    config.knobs.retry_max = Duration::from_secs(5);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        !unavailable(ev).is_empty()
    }));
    let errors = unavailable(&events);
    assert_eq!(errors.len(), 1);
    let EngineError::Unavailable(message) = &errors[0] else {
        panic!("spodziewano Unavailable: {:?}", errors[0]);
    };
    assert_eq!(
        message,
        "Dostawca modelu zablokował fragment wypowiedzi. Łączę ponownie."
    );
    assert!(
        translator.dropped_input_ms() > 0,
        "segment z częściowym audio po filtrze ma być policzony jako utracony"
    );
    accepted_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("po filtrze treści reconnect ma być natychmiastowy");
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po-filtrze") && connected_count(ev) == 1
    }));
    assert_eq!(output_texts(&events), vec!["po-filtrze"]);
    assert_eq!(unavailable(&events).len(), 1);
    assert_eq!(audio_events(&events).len(), 2);
}

#[test]
fn discarded_failed_exchange_raises_no_warning_or_count() {
    let (created_tx, created_rx) = mpsc::channel::<()>();
    let (trigger_tx, trigger_rx) = mpsc::channel::<()>();
    let trigger_rx = Arc::new(Mutex::new(trigger_rx));
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut creates = 0;
        while let Some(message) = next_json(&mut ws) {
            if message_type(&message) != "response.create" {
                continue;
            }
            creates += 1;
            if creates == 1 {
                let _ = ws.send(created_id("r1"));
                let _ = created_tx.send(());
                if let Ok(rx) = trigger_rx.lock() {
                    let _ = rx.recv_timeout(WAIT);
                }
                let _ = ws.send(failed_done(
                    "r1",
                    json!({"reason": "server_error", "error": {"code": "server_error", "message": "TAJNE"}}),
                ));
            } else {
                let _ = ws.send(created_id("r2"));
                let _ = ws.send(delta_id("r2", &[100]));
                let _ = ws.send(transcript_done_id("r2", "po"));
                let _ = ws.send(response_done_id("r2"));
            }
        }
    });
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    push_utterance(&mut translator, 1);
    created_rx.recv_timeout(WAIT).expect("created poszło");
    translator.discard_pending();
    let _ = trigger_tx.send(());
    push_utterance(&mut translator, 2);
    assert!(collect_until(&mut translator, &mut events, |ev| {
        output_texts(ev).iter().any(|text| text == "po")
    }));
    assert_eq!(translator.dropped_input_ms(), 0);
    assert!(
        unavailable(&events).is_empty(),
        "{:?}",
        unavailable(&events)
    );
    assert!(rejected(&events).is_empty());
    assert_eq!(output_texts(&events), vec!["po"]);
    assert_eq!(audio_events(&events).len(), 1);
}

#[test]
fn idle_connected_resets_attempts_before_next_disconnect() {
    let accepts = Arc::new(Mutex::new(Vec::new()));
    let accepts_s = Arc::clone(&accepts);
    let (close_tx, close_rx) = mpsc::channel::<()>();
    let close_rx = Arc::new(Mutex::new(close_rx));
    let (closed_tx, closed_rx) = mpsc::channel::<Instant>();
    let addr = serve(move |index, stream| {
        if let Ok(mut entries) = accepts_s.lock() {
            entries.push((index, Instant::now()));
        }
        if index < 2 {
            accept_ws(stream, Some((503, "unavailable")), discard());
            return;
        }
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        if index == 2 {
            ws.get_mut()
                .set_read_timeout(Some(Duration::from_millis(10)))
                .ok();
            let deadline = Instant::now() + WAIT;
            loop {
                if Instant::now() >= deadline {
                    break;
                }
                if close_rx
                    .lock()
                    .map(|rx| rx.try_recv().is_ok())
                    .unwrap_or(false)
                {
                    break;
                }
                match ws.read() {
                    Ok(_) => {}
                    Err(tungstenite::Error::Io(err))
                        if matches!(
                            err.kind(),
                            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                        ) => {}
                    Err(_) => break,
                }
            }
            drop(ws);
            let _ = closed_tx.send(Instant::now());
            return;
        }
        while next_json(&mut ws).is_some() {}
    });
    let mut config = local_config(addr);
    config.knobs.retry_min = Duration::from_millis(60);
    config.knobs.retry_max = Duration::from_millis(500);
    config.knobs.connected_idle = Duration::from_millis(100);
    let mut translator = OpenRouterSpeechTranslator::with_config(config);
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |ev| {
        connected_count(ev) == 1
    }));
    let _ = close_tx.send(());
    let closed_at = closed_rx.recv_timeout(WAIT).expect("żywa sesja zamknięta");
    let deadline = Instant::now() + Duration::from_secs(2);
    while accepts.lock().map(|entries| entries.len()).unwrap_or(0) < 4 && Instant::now() < deadline
    {
        events.extend(translator.poll());
        thread::sleep(Duration::from_millis(5));
    }
    let times = accepts
        .lock()
        .map(|entries| entries.clone())
        .unwrap_or_default();
    assert!(times.len() >= 4, "brak reconnectu: {times:?}");
    let gap = times[3].1.duration_since(closed_at);
    assert!(
        gap >= Duration::from_millis(20),
        "reconnect za wcześnie: {gap:?}"
    );
    assert!(
        gap < Duration::from_millis(180),
        "Connected na bezczynności nie wyzerował prób: {gap:?}"
    );
}

struct RefResampler {
    last: f32,
    phase: f32,
    started: bool,
}

impl RefResampler {
    fn new() -> Self {
        Self {
            last: 0.0,
            phase: 0.0,
            started: false,
        }
    }

    fn process(&mut self, input: &[f32]) -> Vec<f32> {
        let mut out = Vec::with_capacity(input.len() * 3 / 2 + 1);
        for &sample in input {
            if !self.started {
                self.started = true;
                self.last = sample;
                out.push(sample);
                self.phase = 2.0 / 3.0;
                continue;
            }
            while self.phase < 1.0 {
                out.push(self.last + (sample - self.last) * self.phase);
                self.phase += 2.0 / 3.0;
            }
            self.phase -= 1.0;
            self.last = sample;
        }
        out
    }
}

fn decode_append_samples(message: &Value) -> Vec<f32> {
    let data = message
        .get("audio")
        .and_then(Value::as_str)
        .expect("append z audio");
    let bytes = base64_decode(data).expect("base64");
    let (pairs, rest) = bytes.as_chunks::<2>();
    assert!(rest.is_empty());
    pairs
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
        .collect()
}

fn segments_server(segments: Arc<Mutex<Vec<Vec<f32>>>>) -> SocketAddr {
    let ids = Arc::new(AtomicUsize::new(0));
    serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        if read_update_and_confirm(&mut ws).is_none() {
            return;
        }
        let mut current = Vec::new();
        while let Some(message) = next_json(&mut ws) {
            match message_type(&message) {
                "input_audio_buffer.append" => {
                    current.extend(decode_append_samples(&message));
                }
                "input_audio_buffer.commit" => {
                    if let Ok(mut segments) = segments.lock() {
                        segments.push(std::mem::take(&mut current));
                    }
                }
                "response.create" => {
                    let id = format!("r{}", ids.fetch_add(1, Ordering::SeqCst) + 1);
                    let _ = ws.send(created_id(&id));
                    let _ = ws.send(response_done_id(&id));
                }
                _ => {}
            }
        }
    })
}

fn expected_segments(frames: &[Vec<f32>]) -> Vec<Vec<f32>> {
    let mut vad = Vad::new(VadOptions {
        max_segment_ms: 9000,
        silence_hold_ms: 300,
        ..VadOptions::default()
    });
    let mut segments = Vec::new();
    for frame in frames {
        segments.extend(vad.push_frame(frame));
    }
    segments
}

fn assert_audio_close(actual: &[f32], expected: &[f32]) {
    assert_eq!(actual.len(), expected.len());
    for (index, (left, right)) in actual.iter().zip(expected).enumerate() {
        assert!(
            (left - right).abs() < 1e-4,
            "próbka {index}: {left} != {right}"
        );
    }
}

#[test]
fn resampler_resets_after_pause_between_segments() {
    let segments = Arc::new(Mutex::new(Vec::new()));
    let addr = segments_server(Arc::clone(&segments));
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut frames = utterance(11);
    let second = utterance(22);
    frames.extend(second.iter().cloned());
    let expected = expected_segments(&frames);
    assert_eq!(expected.len(), 2);
    let mut first_resampler = RefResampler::new();
    let want_first = first_resampler.process(&expected[0]);
    let mut second_resampler = RefResampler::new();
    let want_second = second_resampler.process(&expected[1]);
    push_frames(&mut translator, &frames);
    let deadline = Instant::now() + WAIT;
    while segments.lock().map(|s| s.len()).unwrap_or(0) < 2 && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(2));
    }
    let got = segments.lock().map(|s| s.clone()).unwrap_or_default();
    assert_eq!(got.len(), 2);
    assert_audio_close(&got[0], &want_first);
    assert_audio_close(&got[1], &want_second);
}

#[test]
fn resampler_keeps_state_across_forced_cut() {
    let segments = Arc::new(Mutex::new(Vec::new()));
    let addr = segments_server(Arc::clone(&segments));
    let mut translator = OpenRouterSpeechTranslator::with_config(local_config(addr));
    let mut frames: Vec<Vec<f32>> = (0..150).map(|index| speech_frame(7, index)).collect();
    frames.extend((0..5).map(|_| vec![0.0; 1024]));
    let expected = expected_segments(&frames);
    assert!(expected.len() >= 2, "brak cięcia przy limicie tury");
    let mut resampler = RefResampler::new();
    let wants: Vec<Vec<f32>> = expected
        .iter()
        .map(|segment| resampler.process(segment))
        .collect();
    push_frames(&mut translator, &frames);
    let deadline = Instant::now() + WAIT;
    while segments.lock().map(|s| s.len()).unwrap_or(0) < expected.len()
        && Instant::now() < deadline
    {
        thread::sleep(Duration::from_millis(2));
    }
    let got = segments.lock().map(|s| s.clone()).unwrap_or_default();
    assert_eq!(got.len(), expected.len());
    for (actual, expected) in got.iter().zip(&wants) {
        assert_audio_close(actual, expected);
    }
}

#[test]
fn session_update_includes_liturgical_glossary_only_for_polish_target() {
    let capture_instructions = |source: &str, target: &str| -> String {
        let (tx, rx) = mpsc::channel();
        let addr = serve(move |_index, stream| {
            let Some(mut ws) = accept_ws(stream, None, discard()) else {
                return;
            };
            while let Ok(message) = ws.read() {
                if let Message::Text(text) = message
                    && let Ok(value) = serde_json::from_str::<Value>(&text)
                    && value.get("type").and_then(Value::as_str) == Some("session.update")
                {
                    let instructions = value
                        .pointer("/session/instructions")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    let _ = tx.send(instructions);
                    let _ = ws.send(server_json(json!({"type": "session.updated"})));
                    break;
                }
            }
        });
        let mut config =
            OpenRouterSpeechConfig::new(KEY.to_owned(), source, target).expect("konfiguracja");
        config.knobs.endpoint = format!("ws://{addr}{PATH}?{MODEL_QUERY}");
        let _translator = OpenRouterSpeechTranslator::with_config(config);
        rx.recv_timeout(WAIT).expect("instrukcje session.update")
    };

    let pl = capture_instructions("fr", "pl");
    assert!(pl.contains("Dominus vobiscum -> Pan z wami."), "{pl}");
    assert!(pl.contains("Il Signore sia con voi"), "{pl}");
    assert!(pl.contains("Never invent"), "{pl}");

    let en = capture_instructions("fr", "en");
    assert!(!en.contains("Pan z wami"), "{en}");
}
