//! Testy adapterów chmurowych silników na lokalnych serwerach HTTP (bez sieci).
//!
//! Maki wiernie odwzorowują rzeczywiste kontrakty: Soniox (upload → transkrypcja →
//! polling → transkrypt → sprzątanie), Inworld (`Basic`, JSON z `audioContent`),
//! Workers AI (oficjalne REST Cloudflare) i OpenRouter (`chat/completions`).

use broadcaster::chunking::SAMPLE_RATE;
use broadcaster::google_adapters::base64_encode;
use broadcaster::online_adapters::{
    ApiKey, InworldTts, OnlineClientConfig, OpenRouterTranslator, SonioxStt, WorkersAiTranslator,
};
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use broadcaster::wav::{Mono, encode_pcm16_mono};
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const SECRET: &str = "sk-super-secret-key-999";
/// Klucz Inworld jest już base64 (`key_id:secret`) i idzie do `Basic` bez zmian.
const INWORLD_KEY: &str = "dGVzdC1rZXktaWQ6dGVzdC1zZWNyZXQ=";

/// Odpowiedź mocka HTTP.
#[derive(Clone)]
struct MockResponse {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
}

impl MockResponse {
    fn json(status: u16, body: &str) -> Self {
        Self {
            status,
            content_type: "application/json",
            body: body.as_bytes().to_vec(),
        }
    }
}

type RecordedRequests = Arc<Mutex<Vec<(String, Vec<u8>)>>>;

/// Lokalny serwer HTTP: odpowiedzi kolejnych połączeń + zapis żądań.
struct MockServer {
    addr: SocketAddr,
    connections: Arc<AtomicUsize>,
    requests: RecordedRequests,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl MockServer {
    /// `responses`: odpowiedź dla kolejnych połączeń; `None` = bez odpowiedzi
    /// (trzyma połączenie otwarte, do testu limitu czasu).
    fn start(responses: Vec<Option<MockResponse>>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.set_nonblocking(true).expect("tryb nieblokujący");
        let addr = listener.local_addr().expect("adres");
        let connections = Arc::new(AtomicUsize::new(0));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let handle = thread::spawn({
            let connections = Arc::clone(&connections);
            let requests = Arc::clone(&requests);
            let stop = Arc::clone(&stop);
            move || {
                let mut index = 0;
                while !stop.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            stream.set_nonblocking(false).expect("tryb blokujący");
                            let (headers, body) = read_request(&mut stream);
                            requests.lock().unwrap().push((headers, body));
                            connections.fetch_add(1, Ordering::SeqCst);
                            let response = responses.get(index).cloned().flatten();
                            index += 1;
                            match response {
                                Some(response) => write_response(&mut stream, &response),
                                None => {
                                    while !stop.load(Ordering::SeqCst) {
                                        thread::sleep(Duration::from_millis(5));
                                    }
                                }
                            }
                        }
                        Err(error) if error.kind() == ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(1));
                        }
                        Err(_) => break,
                    }
                }
            }
        });
        Self {
            addr,
            connections,
            requests,
            stop,
            handle: Some(handle),
        }
    }

    fn url(&self) -> String {
        format!("http://{}", self.addr)
    }

    fn connections(&self) -> usize {
        self.connections.load(Ordering::SeqCst)
    }

    /// Chwila na ewentualne spóźnione połączenia, potem liczba połączeń.
    fn settled_connections(&self) -> usize {
        thread::sleep(Duration::from_millis(100));
        self.connections()
    }

    fn requests(&self) -> Vec<(String, Vec<u8>)> {
        self.requests.lock().unwrap().clone()
    }
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Czyta nagłówki żądania i ciało wskazane przez `Content-Length`.
fn read_request(stream: &mut TcpStream) -> (String, Vec<u8>) {
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .expect("limit czasu");
    let mut headers = Vec::new();
    let mut byte = [0u8; 1];
    while !headers.ends_with(b"\r\n\r\n") {
        let n = stream.read(&mut byte).expect("nagłówki żądania");
        assert!(n > 0, "połączenie zamknięte przed nagłówkami");
        headers.push(byte[0]);
    }
    let text = String::from_utf8_lossy(&headers).into_owned();
    let length: usize = text
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.eq_ignore_ascii_case("content-length")
                .then(|| value.trim().parse().ok())?
        })
        .unwrap_or(0);
    let mut body = vec![0u8; length];
    if length > 0 {
        stream.read_exact(&mut body).expect("ciało żądania");
    }
    (text, body)
}

fn write_response(stream: &mut TcpStream, response: &MockResponse) {
    let reason = match response.status {
        200 => "OK",
        201 => "Created",
        401 => "Unauthorized",
        429 => "Too Many Requests",
        _ => "Error",
    };
    let head = format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        response.status,
        response.content_type,
        response.body.len()
    );
    stream
        .write_all(head.as_bytes())
        .expect("nagłówki odpowiedzi");
    stream.write_all(&response.body).expect("ciało odpowiedzi");
    stream.flush().expect("flush odpowiedzi");
}

fn config(server: &MockServer) -> OnlineClientConfig {
    OnlineClientConfig {
        base_url: server.url(),
        api_key: ApiKey::new(SECRET),
        model: String::new(),
        timeout: Duration::from_secs(2),
        max_retries: 1,
    }
}

fn header_value(headers: &str, name: &str) -> String {
    headers
        .lines()
        .find_map(|line| {
            let (header_name, value) = line.split_once(':')?;
            header_name
                .eq_ignore_ascii_case(name)
                .then(|| value.trim().to_owned())
        })
        .unwrap_or_else(|| panic!("brak nagłówka {name}: {headers}"))
}

fn assert_bearer(headers: &str) {
    assert_eq!(
        header_value(headers, "authorization"),
        format!("Bearer {SECRET}"),
        "{headers}"
    );
}

fn json_body(body: &[u8]) -> serde_json::Value {
    serde_json::from_slice(body).expect("JSON żądania")
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

#[test]
fn soniox_stt_uploads_polls_and_fetches_transcript() {
    let server = MockServer::start(vec![
        Some(MockResponse::json(
            201,
            r#"{"id":"file-1","filename":"audio.wav","size":10,"created_at":"2026-01-01T00:00:00Z"}"#,
        )),
        Some(MockResponse::json(
            201,
            r#"{"id":"tr-1","status":"queued","model":"stt-async-v6"}"#,
        )),
        Some(MockResponse::json(
            200,
            r#"{"id":"tr-1","status":"processing"}"#,
        )),
        Some(MockResponse::json(
            200,
            r#"{"id":"tr-1","status":"completed"}"#,
        )),
        Some(MockResponse::json(
            200,
            r#"{"id":"tr-1","text":"Witaj świecie","tokens":[{"text":"Witaj","start_ms":0,"end_ms":10,"confidence":0.9}]}"#,
        )),
        Some(MockResponse::json(200, "{}")),
        Some(MockResponse::json(200, "{}")),
    ]);
    let mut stt = SonioxStt::new(config(&server));
    let samples = [0.0f32, 0.5, -0.5];
    let text = stt.transcribe(&samples, "pl").expect("transkrypcja");
    assert_eq!(text, "Witaj świecie");

    let requests = server.requests();
    assert_eq!(requests.len(), 7, "{requests:?}");

    // 1. Upload pliku: multipart z polem `file` i WAV.
    let (headers, body) = &requests[0];
    assert!(headers.starts_with("POST /v1/files HTTP/1.1"), "{headers}");
    assert_bearer(headers);
    let content_type = header_value(headers, "content-type");
    assert!(
        content_type.starts_with("multipart/form-data; boundary="),
        "{content_type}"
    );
    let boundary = content_type
        .split("boundary=")
        .nth(1)
        .expect("boundary")
        .to_owned();
    assert!(body.starts_with(format!("--{boundary}\r\n").as_bytes()));
    assert!(contains(
        body,
        b"Content-Disposition: form-data; name=\"file\"; filename=\"audio.wav\""
    ));
    let wav = encode_pcm16_mono(&Mono {
        sample_rate: SAMPLE_RATE,
        samples: samples.to_vec(),
    });
    assert!(contains(body, &wav), "brak WAV w ciele multipart");
    assert!(body.ends_with(format!("\r\n--{boundary}--\r\n").as_bytes()));

    // 2. Utworzenie transkrypcji: JSON z file_id, modelem i podpowiedzią języka.
    let (headers, body) = &requests[1];
    assert!(
        headers.starts_with("POST /v1/transcriptions HTTP/1.1"),
        "{headers}"
    );
    assert_bearer(headers);
    let json = json_body(body);
    assert_eq!(json["file_id"], "file-1");
    assert_eq!(json["model"], "stt-async-v6");
    assert_eq!(json["language_hints"], serde_json::json!(["pl"]));

    // 3. Polling statusu.
    assert!(
        requests[2]
            .0
            .starts_with("GET /v1/transcriptions/tr-1 HTTP/1.1"),
        "{}",
        requests[2].0
    );
    assert!(
        requests[3]
            .0
            .starts_with("GET /v1/transcriptions/tr-1 HTTP/1.1"),
        "{}",
        requests[3].0
    );
    assert_bearer(&requests[3].0);

    // 4. Pełny transkrypt.
    assert!(
        requests[4]
            .0
            .starts_with("GET /v1/transcriptions/tr-1/transcript HTTP/1.1"),
        "{}",
        requests[4].0
    );

    // 5. Sprzątanie: transkrypcja, potem plik.
    assert!(
        requests[5]
            .0
            .starts_with("DELETE /v1/transcriptions/tr-1 HTTP/1.1"),
        "{}",
        requests[5].0
    );
    assert!(
        requests[6]
            .0
            .starts_with("DELETE /v1/files/file-1 HTTP/1.1"),
        "{}",
        requests[6].0
    );
}

#[test]
fn soniox_stt_reports_error_status_and_cleans_up() {
    let server = MockServer::start(vec![
        Some(MockResponse::json(201, r#"{"id":"file-1"}"#)),
        Some(MockResponse::json(
            201,
            r#"{"id":"tr-1","status":"queued"}"#,
        )),
        Some(MockResponse::json(
            200,
            r#"{"id":"tr-1","status":"error","error_type":"transcription_error","error_message":"nieobsługiwany format"}"#,
        )),
        Some(MockResponse::json(200, "{}")),
        Some(MockResponse::json(200, "{}")),
    ]);
    let mut stt = SonioxStt::new(config(&server));
    let error = stt.transcribe(&[0.0], "pl").unwrap_err();
    let message = format!("{error}");
    assert!(message.contains("nieobsługiwany format"), "{message}");
    assert!(!message.contains(SECRET), "wyciek klucza: {message}");

    let requests = server.requests();
    assert_eq!(requests.len(), 5, "{requests:?}");
    assert!(
        requests[3]
            .0
            .starts_with("DELETE /v1/transcriptions/tr-1 HTTP/1.1"),
        "{}",
        requests[3].0
    );
    assert!(
        requests[4]
            .0
            .starts_with("DELETE /v1/files/file-1 HTTP/1.1"),
        "{}",
        requests[4].0
    );
}

#[test]
fn soniox_stt_401_does_not_retry_and_hides_key() {
    let server = MockServer::start(vec![Some(MockResponse::json(401, "{}"))]);
    let mut stt = SonioxStt::new(config(&server));
    let error = stt.transcribe(&[0.0], "pl").unwrap_err();
    assert_eq!(
        error,
        EngineError::Unavailable(
            "klucz API odrzucony: nieprawidłowy albo bez uprawnień do tej usługi".into()
        )
    );
    assert_eq!(server.settled_connections(), 1);
    assert!(!format!("{error}").contains(SECRET));
}

#[test]
fn openrouter_translator_parses_chat_completion() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"choices":[{"message":{"content":"\n\nBonjour "}}]}"#,
    ))]);
    let mut translator = OpenRouterTranslator::new(config(&server));
    let translated = translator
        .translate("Hello", "en", "fr")
        .expect("tłumaczenie");
    assert_eq!(translated, "Bonjour");

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /chat/completions HTTP/1.1"),
        "{headers}"
    );
    assert_bearer(headers);
    let json = json_body(body);
    assert_eq!(json["model"], "google/gemini-2.5-flash-lite");
    // Kontekst liturgiczny w wiadomości systemowej, sam tekst w wiadomości
    // użytkownika (model bez kontekstu tłumaczył „Pan z wami” jako „With you”).
    assert_eq!(json["messages"][0]["role"], "system");
    let system = json["messages"][0]["content"].as_str().unwrap();
    assert!(system.contains("Catholic Mass"), "{system}");
    assert!(system.contains("from en to fr"), "{system}");
    assert_eq!(json["messages"][1]["role"], "user");
    assert_eq!(json["messages"][1]["content"], "Hello");
}

#[test]
fn openrouter_uses_default_base_url_and_honors_model_override() {
    let empty = OnlineClientConfig {
        base_url: String::new(),
        api_key: ApiKey::new(SECRET),
        model: String::new(),
        timeout: Duration::from_secs(1),
        max_retries: 0,
    };
    let debug = format!("{:?}", OpenRouterTranslator::new(empty));
    assert!(debug.contains("https://openrouter.ai/api/v1"), "{debug}");
    assert!(debug.contains("google/gemini-2.5-flash-lite"), "{debug}");

    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"choices":[{"message":{"content":"ok"}}]}"#,
    ))]);
    let mut translator = OpenRouterTranslator::new(OnlineClientConfig {
        model: "custom-model".into(),
        ..config(&server)
    });
    translator
        .translate("Hello", "en", "fr")
        .expect("tłumaczenie");
    let requests = server.requests();
    assert_eq!(json_body(&requests[0].1)["model"], "custom-model");
}

#[test]
fn workers_ai_translator_calls_official_cloudflare_rest() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"result":{"translated_text":"Cześć"},"success":true}"#,
    ))]);
    let mut translator = WorkersAiTranslator::new(config(&server), "acc-1");
    let translated = translator
        .translate("Hello", "en", "pl")
        .expect("tłumaczenie");
    assert_eq!(translated, "Cześć");

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /client/v4/accounts/acc-1/ai/run/@cf/meta/m2m100-1.2b HTTP/1.1"),
        "{headers}"
    );
    assert_bearer(headers);
    let json = json_body(body);
    assert_eq!(json["text"], "Hello");
    assert_eq!(json["source_lang"], "en");
    assert_eq!(json["target_lang"], "pl");
}

#[test]
fn inworld_tts_uses_basic_auth_and_decodes_audio_content() {
    let audio = Mono {
        sample_rate: SAMPLE_RATE,
        samples: vec![0.25, -0.25, 0.5],
    };
    let audio_content = base64_encode(&encode_pcm16_mono(&audio));
    let response = format!(
        r#"{{"audioContent":"{audio_content}","usage":{{"processedCharactersCount":5,"modelId":"inworld-tts-2"}}}}"#
    );
    let server = MockServer::start(vec![Some(MockResponse::json(200, &response))]);
    let mut tts = InworldTts::new(
        OnlineClientConfig {
            api_key: ApiKey::new(INWORLD_KEY),
            ..config(&server)
        },
        "voice-1",
    );
    let samples = tts.synthesize("Witaj", "pl").expect("synteza");
    assert_eq!(samples.len(), audio.samples.len());
    for (got, want) in samples.iter().zip(&audio.samples) {
        assert!((got - want).abs() < 1e-4, "{got} != {want}");
    }

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /tts/v1/voice HTTP/1.1"),
        "{headers}"
    );
    assert_eq!(
        header_value(headers, "authorization"),
        format!("Basic {INWORLD_KEY}")
    );
    let json = json_body(body);
    assert_eq!(json["text"], "Witaj");
    assert_eq!(json["voiceId"], "voice-1");
    assert_eq!(json["modelId"], "inworld-tts-2");
    assert_eq!(json["language"], "pl");
    assert_eq!(json["audioConfig"]["audioEncoding"], "LINEAR16");
    assert_eq!(
        json["audioConfig"]["sampleRateHertz"],
        serde_json::json!(SAMPLE_RATE)
    );
}

#[test]
fn inworld_tts_without_audio_content_fails_cleanly() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"usage":{"processedCharactersCount":5,"modelId":"inworld-tts-2"}}"#,
    ))]);
    let mut tts = InworldTts::new(config(&server), "voice-1");
    let error = tts.synthesize("Witaj", "pl").unwrap_err();
    let message = format!("{error}");
    assert!(message.contains("audioContent"), "{message}");
    assert!(!message.contains(SECRET), "wyciek klucza: {message}");
}

#[test]
fn empty_api_key_fails_without_network_call() {
    let server = MockServer::start(vec![]);
    let mut stt = SonioxStt::new(OnlineClientConfig {
        api_key: ApiKey::new(""),
        ..config(&server)
    });
    let error = stt.transcribe(&[0.1], "pl").unwrap_err();
    assert_eq!(error, EngineError::Unavailable("brak klucza API".into()));
    assert_eq!(server.settled_connections(), 0);
}

#[test]
fn http_401_does_not_retry() {
    let server = MockServer::start(vec![Some(MockResponse::json(401, "{}"))]);
    let mut translator = OpenRouterTranslator::new(config(&server));
    let error = translator.translate("Hello", "en", "fr").unwrap_err();
    assert_eq!(
        error,
        EngineError::Unavailable(
            "klucz API odrzucony: nieprawidłowy albo bez uprawnień do tej usługi".into()
        )
    );
    assert_eq!(server.settled_connections(), 1);
}

#[test]
fn http_429_retries_and_succeeds() {
    let server = MockServer::start(vec![
        Some(MockResponse::json(429, "{}")),
        Some(MockResponse::json(
            200,
            r#"{"choices":[{"message":{"content":"ok"}}]}"#,
        )),
    ]);
    let mut translator = OpenRouterTranslator::new(config(&server));
    assert_eq!(
        translator
            .translate("Hello", "en", "fr")
            .expect("ponowienie"),
        "ok"
    );
    assert_eq!(server.connections(), 2);
}

#[test]
fn timeout_maps_to_engine_timeout() {
    let server = MockServer::start(vec![None]);
    let mut translator = OpenRouterTranslator::new(OnlineClientConfig {
        timeout: Duration::from_millis(100),
        ..config(&server)
    });
    assert_eq!(
        translator.translate("Hello", "en", "fr").unwrap_err(),
        EngineError::Timeout
    );
}

#[test]
fn api_key_never_appears_in_debug_display_or_errors() {
    let key = ApiKey::new(SECRET);
    assert_eq!(format!("{key:?}"), "[REDACTED]");
    assert_eq!(format!("{key}"), "[REDACTED]");

    let server = MockServer::start(vec![Some(MockResponse::json(401, "{}"))]);
    let mut outputs = vec![
        format!("{:?}", config(&server)),
        format!("{:?}", SonioxStt::new(config(&server))),
        format!("{:?}", OpenRouterTranslator::new(config(&server))),
        format!("{:?}", WorkersAiTranslator::new(config(&server), "acc-1")),
        format!("{:?}", InworldTts::new(config(&server), "voice-1")),
    ];
    assert!(
        outputs[0].contains("api_key: \"[REDACTED]\""),
        "{}",
        outputs[0]
    );

    let mut translator = OpenRouterTranslator::new(config(&server));
    let error = translator.translate("Hello", "en", "fr").unwrap_err();
    outputs.push(format!("{error}"));
    outputs.push(format!("{error:?}"));
    for output in outputs {
        assert!(!output.contains(SECRET), "wyciek klucza: {output}");
    }
}

/// Gniazdo, które przyjmuje połączenie TCP i od razu je zamyka (handshake TLS się nie uda).
fn closing_listener() -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let addr = listener.local_addr().expect("addr");
    thread::spawn(move || {
        for stream in listener.incoming().take(4) {
            drop(stream);
        }
    });
    addr
}

/// Regresja: ureq bez dostawcy TLS panikował na każdym `https://` (prawdziwe API
/// providerów). Błąd połączenia TLS ma być zwykłym błędem silnika, nie panic.
#[test]
fn https_request_fails_cleanly_instead_of_panicking() {
    let addr = closing_listener();
    let mut translator = OpenRouterTranslator::new(OnlineClientConfig {
        base_url: format!("https://{addr}"),
        api_key: ApiKey::new(SECRET),
        model: String::new(),
        timeout: Duration::from_secs(2),
        max_retries: 0,
    });
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        translator.translate("Pan z wami", "pl", "en")
    }));
    let result = result.expect("żądanie https nie może panikować");
    assert!(
        matches!(
            result,
            Err(EngineError::Unavailable(_)) | Err(EngineError::Timeout)
        ),
        "oczekiwany błąd sieci, jest {result:?}"
    );
}
