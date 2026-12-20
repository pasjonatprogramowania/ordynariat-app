//! Testy adapterów chmurowych silników na lokalnych serwerach HTTP (bez sieci).

use broadcaster::chunking::SAMPLE_RATE;
use broadcaster::online_adapters::{
    ApiKey, InworldTts, OnlineClientConfig, OpenRouterTranslator, SonioxStt, WorkersAiTranslator,
};
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use broadcaster::wav::{Mono, encode_pcm16_mono, parse_pcm16_mono};
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const SECRET: &str = "sk-super-secret-key-999";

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

    fn wav(body: Vec<u8>) -> Self {
        Self {
            status: 200,
            content_type: "audio/wav",
            body,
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
        model: "test-model".into(),
        timeout: Duration::from_secs(2),
        max_retries: 1,
    }
}

fn assert_bearer(headers: &str) {
    assert!(
        headers
            .to_ascii_lowercase()
            .contains(&format!("authorization: bearer {SECRET}")),
        "brak nagłówka Bearer: {headers}"
    );
}

#[test]
fn soniox_stt_sends_bearer_and_wav() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"text":"Witaj świecie"}"#,
    ))]);
    let mut stt = SonioxStt::new(config(&server));
    let text = stt
        .transcribe(&[0.0, 0.5, -0.5], "pl")
        .expect("transkrypcja");
    assert_eq!(text, "Witaj świecie");

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /v1/transcribe?lang=pl HTTP/1.1"),
        "{headers}"
    );
    assert_bearer(headers);
    let wav = parse_pcm16_mono(body).expect("WAV w żądaniu");
    assert_eq!(wav.sample_rate, SAMPLE_RATE);
    assert_eq!(wav.samples.len(), 3);
}

#[test]
fn openrouter_translator_parses_chat_completion() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"choices":[{"message":{"content":"Bonjour"}}]}"#,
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
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["model"], "test-model");
    assert!(
        json["messages"][0]["content"]
            .as_str()
            .unwrap()
            .contains("Hello")
    );
}

#[test]
fn workers_ai_translator_parses_translated_text() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"translated_text":"Cześć"}"#,
    ))]);
    let mut translator = WorkersAiTranslator::new(config(&server));
    let translated = translator
        .translate("Hello", "en", "pl")
        .expect("tłumaczenie");
    assert_eq!(translated, "Cześć");

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(headers.starts_with("POST /translate HTTP/1.1"), "{headers}");
    assert_bearer(headers);
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["text"], "Hello");
    assert_eq!(json["source_lang"], "en");
    assert_eq!(json["target_lang"], "pl");
}

#[test]
fn inworld_tts_decodes_wav_response() {
    let audio = Mono {
        sample_rate: 24_000,
        samples: vec![0.25, -0.25, 0.5],
    };
    let server = MockServer::start(vec![Some(MockResponse::wav(encode_pcm16_mono(&audio)))]);
    let mut tts = InworldTts::new(config(&server), "voice-1");
    let samples = tts.synthesize("Witaj", "pl").expect("synteza");
    assert_eq!(samples.len(), audio.samples.len());
    for (got, want) in samples.iter().zip(&audio.samples) {
        assert!((got - want).abs() < 1e-4, "{got} != {want}");
    }

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(headers.starts_with("POST /tts HTTP/1.1"), "{headers}");
    assert_bearer(headers);
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["text"], "Witaj");
    assert_eq!(json["lang"], "pl");
    assert_eq!(json["voice"], "voice-1");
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
        EngineError::Unavailable("nieprawidłowy klucz API".into())
    );
    assert_eq!(server.settled_connections(), 1);
}

#[test]
fn http_429_retries_and_succeeds() {
    let server = MockServer::start(vec![
        Some(MockResponse::json(429, "{}")),
        Some(MockResponse::json(200, r#"{"text":"ok"}"#)),
    ]);
    let mut stt = SonioxStt::new(config(&server));
    assert_eq!(stt.transcribe(&[0.0], "pl").expect("ponowienie"), "ok");
    assert_eq!(server.connections(), 2);
}

#[test]
fn timeout_maps_to_engine_timeout() {
    let server = MockServer::start(vec![None]);
    let mut stt = SonioxStt::new(OnlineClientConfig {
        timeout: Duration::from_millis(100),
        ..config(&server)
    });
    assert_eq!(
        stt.transcribe(&[0.0], "pl").unwrap_err(),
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
        format!("{:?}", WorkersAiTranslator::new(config(&server))),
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
