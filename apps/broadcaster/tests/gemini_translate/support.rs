//! Wspólne narzędzia testów tłumaczenia: lokalny serwer WebSocket i komunikaty modelu.

use std::io::Read;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{Duration, Instant};

use broadcaster::gemini_translate::{
    GeminiLiveTranslator, GeminiTranslateConfig, LiveTranslator, TranslateEvent,
};
use broadcaster::google_adapters::{base64_decode, base64_encode};
use serde_json::{Value, json};
use tungstenite::handshake::server::{Request, Response};
use tungstenite::{Message, WebSocket, accept_hdr, http};

/// Klucz testowy; nie może pojawić się w żadnym zdarzeniu, błędzie ani `Debug`.
pub const KEY: &str = "KLUCZ-TESTOWY-672";
/// Ścieżka jak w produkcji; lokalne są tylko host i port.
pub const PATH: &str =
    "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
/// Górny limit czekania na pojedyncze zdarzenie.
pub const WAIT: Duration = Duration::from_secs(3);
/// Częstotliwość dźwięku wejściowego i wyjściowego modelu.
pub const INPUT_RATE: usize = 16_000;
pub const OUTPUT_RATE: usize = 24_000;

/// Co serwer zobaczył w żądaniu połączenia.
#[derive(Debug)]
pub struct Seen {
    pub uri: String,
    pub key_header: Option<String>,
}

/// Uruchamia serwer na 127.0.0.1 (port dowolny); każde połączenie obsługuje `script(numer, gniazdo)`.
pub fn serve<F>(script: F) -> SocketAddr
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
pub fn accept_ws(
    stream: TcpStream,
    status: Option<u16>,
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
                .body(Some("odrzucone".to_owned()))
                .expect("odpowiedź HTTP")),
        }
    };
    accept_hdr(stream, callback).ok()
}

/// Kanał bez czytelnika: wysyłki są cicho pomijane.
pub fn discard<T>() -> Sender<T> {
    mpsc::channel().0
}

/// Komunikat serwera `setupComplete`.
pub fn setup_complete() -> Message {
    Message::text(json!({"setupComplete": {}}).to_string())
}

/// Komunikat serwera z JSON.
pub fn server_json(value: Value) -> Message {
    Message::text(value.to_string())
}

/// Następna wiadomość JSON klienta; `None` po zamknięciu połączenia.
pub fn next_json(ws: &mut WebSocket<TcpStream>) -> Option<Value> {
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
pub fn input_samples(message: &Value) -> Option<Vec<i16>> {
    let audio = message.pointer("/realtimeInput/audio")?;
    assert_eq!(audio["mimeType"], "audio/pcm;rate=16000");
    let bytes = base64_decode(audio["data"].as_str()?).expect("base64 audio");
    let (pairs, rest) = bytes.as_chunks::<2>();
    assert!(rest.is_empty(), "nieparzysta liczba bajtów PCM16");
    Some(pairs.iter().map(|pair| i16::from_le_bytes(*pair)).collect())
}

/// Czy wiadomość klienta to `audioStreamEnd`.
pub fn is_stream_end(message: &Value) -> bool {
    message
        .pointer("/realtimeInput/audioStreamEnd")
        .and_then(Value::as_bool)
        == Some(true)
}

/// Bajty PCM16 LE z próbek.
pub fn pcm_bytes(samples: &[i16]) -> Vec<u8> {
    samples
        .iter()
        .flat_map(|sample| sample.to_le_bytes())
        .collect()
}

/// Komunikat serwera z audio o podanym `mimeType`.
pub fn audio_message_mime(mime: &str, bytes: &[u8]) -> Message {
    server_json(
        json!({"serverContent": {"modelTurn": {"parts": [{"inlineData": {
            "mimeType": mime,
            "data": base64_encode(bytes)
        }}]}}}),
    )
}

/// Komunikat serwera z audio o podanej częstotliwości.
pub fn audio_message_at(rate: u32, bytes: &[u8]) -> Message {
    audio_message_mime(&format!("audio/pcm;rate={rate}"), bytes)
}

/// Komunikat serwera z poprawnym audio 24 kHz.
pub fn audio_message(samples: &[i16]) -> Message {
    audio_message_at(OUTPUT_RATE as u32, &pcm_bytes(samples))
}

/// Komunikat serwera z tekstem wejściowym.
pub fn input_text_message(text: &str) -> Message {
    server_json(json!({"serverContent": {"inputTranscription": {"text": text}}}))
}

/// Komunikat serwera z tekstem wyjściowym.
pub fn output_text_message(text: &str) -> Message {
    server_json(json!({"serverContent": {"outputTranscription": {"text": text}}}))
}

/// Komunikat serwera `generationComplete`: koniec tury modelu.
pub fn generation_complete_message() -> Message {
    server_json(json!({"serverContent": {"generationComplete": true}}))
}

/// Komunikat serwera `turnComplete`: koniec tury modelu.
pub fn turn_complete_message() -> Message {
    server_json(json!({"serverContent": {"turnComplete": true}}))
}

/// Komunikat serwera `goAway`: prośba o przełączenie sesji.
pub fn go_away_message() -> Message {
    server_json(json!({"goAway": {"timeLeft": "10s"}}))
}

/// Wartość PCM16 próbki `index`: unikalna w zakresie testów, więc zła kolejność jest widoczna.
pub fn value_at(index: usize) -> i16 {
    (((index * 37) % 64_001) as i32 - 32_000) as i16
}

/// Próbki `f32` od numeru `start` (długość `len`); po kwantyzacji wracają jako `value_at`.
pub fn ramp(start: usize, len: usize) -> Vec<f32> {
    (start..start + len)
        .map(|index| f32::from(value_at(index)) / 32_767.0)
        .collect()
}

/// Oczekiwane próbki PCM16 dla `ramp(start, len)`.
pub fn expected(start: usize, len: usize) -> Vec<i16> {
    (start..start + len).map(value_at).collect()
}

/// Próbki wyjściowe modelu jako `f32` (skala `i16 / 32768`).
pub fn expected_output(samples: &[i16]) -> Vec<f32> {
    samples
        .iter()
        .map(|sample| f32::from(*sample) / 32768.0)
        .collect()
}

/// Konfiguracja testowa: lokalny adres, ścieżka produkcyjna, cisza dopiero po 60 s.
pub fn local_config(addr: SocketAddr) -> GeminiTranslateConfig {
    config_for(addr, "en")
}

/// Jak `local_config`, z innym językiem docelowym.
pub fn config_for(addr: SocketAddr, language: &str) -> GeminiTranslateConfig {
    let mut config =
        GeminiTranslateConfig::new(KEY.to_owned(), language, "Kore").expect("konfiguracja testowa");
    config.knobs.endpoint = format!("ws://127.0.0.1:{}{PATH}", addr.port());
    config.knobs.keep_alive_after = Duration::from_secs(60);
    config
}

/// Zbiera zdarzenia, aż `done` uzna listę za kompletną albo minie termin.
pub fn collect_until(
    translator: &mut GeminiLiveTranslator,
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

/// Porcje audio w kolejności emisji.
pub fn audios(events: &[TranslateEvent]) -> Vec<Vec<f32>> {
    events
        .iter()
        .filter_map(|event| match event {
            TranslateEvent::Audio(samples) => Some(samples.clone()),
            _ => None,
        })
        .collect()
}

/// Liczba zdarzeń `Unavailable`.
pub fn unavailable_count(events: &[TranslateEvent]) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, TranslateEvent::Unavailable(_)))
        .count()
}

/// Liczba zdarzeń `Rejected`.
pub fn rejected_count(events: &[TranslateEvent]) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, TranslateEvent::Rejected(_)))
        .count()
}

/// Serwer, który nie odpowiada na handshake: czeka, aż klient zamknie gniazdo.
pub fn hang_until_closed(mut stream: TcpStream, closed: Sender<()>) {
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

/// Czeka, aż `check` da prawdę, najwyżej `WAIT`; bez snu jako synchronizacji, tylko odpytywanie.
pub fn until(mut check: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + WAIT;
    loop {
        if check() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(2));
    }
}

/// Rodzaje zdarzeń w kolejności, do porównań bez zależności od treści.
pub fn kinds(events: &[TranslateEvent]) -> Vec<&'static str> {
    events
        .iter()
        .map(|event| match event {
            TranslateEvent::Audio(_) => "audio",
            TranslateEvent::InputText(_) => "input",
            TranslateEvent::OutputText(_) => "output",
            TranslateEvent::Connected => "connected",
            TranslateEvent::Unavailable(_) => "unavailable",
            TranslateEvent::FormatError(_) => "format",
            TranslateEvent::Rejected(_) => "rejected",
        })
        .collect()
}

/// Liczba zdarzeń `FormatError`.
pub fn format_error_count(events: &[TranslateEvent]) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, TranslateEvent::FormatError(_)))
        .count()
}

/// Komunikat serwera: porcje audio w jednej wiadomości (kilka `inlineData`).
pub fn audio_parts_message(parts: &[&[i16]]) -> Message {
    let parts: Vec<Value> = parts
        .iter()
        .map(|samples| {
            json!({"inlineData": {
                "mimeType": "audio/pcm;rate=24000",
                "data": base64_encode(&pcm_bytes(samples))
            }})
        })
        .collect();
    server_json(json!({"serverContent": {"modelTurn": {"parts": parts}}}))
}
