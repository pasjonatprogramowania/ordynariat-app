//! Testy adapterów Google Cloud i Gemini API na lokalnych serwerach HTTP (bez sieci).

use broadcaster::chunking::{SAMPLE_RATE, Vad};
use broadcaster::google_adapters::{
    GeminiConfig, GeminiStt, GeminiTranslator, GeminiTts, GoogleCloudStt, GoogleCloudSttConfig,
    GoogleCloudTts, GoogleCloudTtsConfig, base64_decode, base64_encode, map_bcp47,
    split_text_chunks,
};
use broadcaster::online_adapters::ApiKey;
use broadcaster::pipeline::{
    EngineError, Engines, Languages, Mode, Pipeline, Step, Stt, Translator, Tts,
};
use broadcaster::sink::MemorySink;
use broadcaster::wav::Mono;
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const SECRET: &str = "google-super-secret-key-999";

// ---------------------------------------------------------------------------
// Atrapa serwera HTTP
// ---------------------------------------------------------------------------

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
                            // Windows Winsock: gniazdo z nasłuchu dziedziczy tryb
                            // nieblokujący, a odczyt żądania ma być blokujący.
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
        403 => "Forbidden",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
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

// ---------------------------------------------------------------------------
// Konfiguracje i pomocniki
// ---------------------------------------------------------------------------

fn cloud_stt_config(server: &MockServer) -> GoogleCloudSttConfig {
    GoogleCloudSttConfig {
        base_url: server.url(),
        api_key: ApiKey::new(SECRET),
        timeout: Duration::from_secs(2),
        max_retries: 1,
        enable_punctuation: true,
    }
}

fn cloud_tts_config(server: &MockServer) -> GoogleCloudTtsConfig {
    GoogleCloudTtsConfig {
        base_url: server.url(),
        api_key: ApiKey::new(SECRET),
        voice_name: "pl-PL-Wavenet-A".into(),
        sample_rate_hz: SAMPLE_RATE,
        timeout: Duration::from_secs(2),
        max_retries: 1,
    }
}

fn gemini_config(server: &MockServer) -> GeminiConfig {
    GeminiConfig {
        base_url: server.url(),
        api_key: ApiKey::new(SECRET),
        model: "gemini-2.5-flash".into(),
        voice_name: "Kore".into(),
        glossary: None,
        timeout: Duration::from_secs(2),
        max_retries: 1,
    }
}

/// Nagłówek klucza API obecny i równy sekretowi (nazwy nagłówków bez wielkości liter).
fn assert_api_key_header(headers: &str, secret: &str) {
    assert!(
        headers
            .to_ascii_lowercase()
            .contains(&format!("x-goog-api-key: {secret}")),
        "brak nagłówka klucza API: {headers}"
    );
}

/// Klucz nie może pojawić się w linii żądania (ścieżka / query).
fn assert_no_key_in_request_line(headers: &str) {
    let request_line = headers.lines().next().unwrap_or_default();
    assert!(
        !request_line.contains(SECRET),
        "klucz w ścieżce URL: {request_line}"
    );
}

/// Surowe próbki `i16` jako bajty LE.
fn raw_s16le(samples: &[i16]) -> Vec<u8> {
    samples.iter().flat_map(|s| s.to_le_bytes()).collect()
}

/// Odtwarza surowe `s16le` z odpowiedzi TTS.
fn decode_raw_s16le(bytes: &[u8]) -> Vec<i16> {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect()
}

// ---------------------------------------------------------------------------
// base64 i mapowanie języka
// ---------------------------------------------------------------------------

#[test]
fn base64_roundtrip_all_paddings() {
    assert_eq!(base64_encode(b""), "");
    assert_eq!(base64_decode("").expect("pusty"), Vec::<u8>::new());

    // 0, 1 i 2 znaki dopełnienia.
    assert_eq!(base64_encode(b"abc"), "YWJj");
    assert_eq!(base64_encode(b"ab"), "YWI=");
    assert_eq!(base64_encode(b"a"), "YQ==");

    for input in [
        b"".as_slice(),
        b"a",
        b"ab",
        b"abc",
        b"abcd",
        "Zażółć gęślą jaźń".as_bytes(),
    ] {
        let encoded = base64_encode(input);
        assert_eq!(base64_decode(&encoded).expect("roundtrip"), input);
    }
    let all_bytes: Vec<u8> = (0..=255).collect();
    assert_eq!(
        base64_decode(&base64_encode(&all_bytes)).expect("wszystkie bajty"),
        all_bytes
    );
}

#[test]
fn base64_decode_ignores_whitespace() {
    assert_eq!(base64_decode(" YW Jj\r\n\t").expect("białe znaki"), b"abc");
    assert_eq!(
        base64_decode("YQ = =").expect("białe znaki w paddingu"),
        b"a"
    );
}

#[test]
fn base64_decode_rejects_bad_input() {
    let error = base64_decode("YW*j").unwrap_err();
    assert!(error.contains("nieprawidłowy znak"), "{error}");
    assert!(base64_decode("Y").is_err(), "niepoprawna długość");
    assert!(base64_decode("A===").is_err(), "za dużo paddingu");
    assert!(base64_decode("YQ==YQ==").is_err(), "dane po paddingu");
    assert!(base64_decode("YQ=").is_err(), "niepoprawna długość");
}

#[test]
fn bcp47_maps_short_codes_and_keeps_full_codes() {
    assert_eq!(map_bcp47("fr"), "fr-FR");
    assert_eq!(map_bcp47("it"), "it-IT");
    assert_eq!(map_bcp47("es"), "es-ES");
    assert_eq!(map_bcp47("pt"), "pt-PT");
    assert_eq!(map_bcp47("de"), "de-DE");
    assert_eq!(map_bcp47("en"), "en-US");
    assert_eq!(map_bcp47("pl"), "pl-PL");
    assert_eq!(map_bcp47("pl-PL"), "pl-PL");
    assert_eq!(map_bcp47("  pl  "), "pl-PL");
    assert_eq!(map_bcp47(""), "en-US");
    assert_eq!(map_bcp47("xx"), "xx");
}

// ---------------------------------------------------------------------------
// Google Cloud STT
// ---------------------------------------------------------------------------

#[test]
fn cloud_stt_sends_key_header_and_linear16_request() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"results":[{"alternatives":[{"transcript":"Witaj"}]},{"alternatives":[{"transcript":"świecie"}]}]}"#,
    ))]);
    let mut stt = GoogleCloudStt::new(cloud_stt_config(&server));
    let text = stt
        .transcribe(&[0.0, 0.5, -0.5], "fr")
        .expect("transkrypcja");
    assert_eq!(text, "Witaj świecie");

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /v1/speech:recognize HTTP/1.1"),
        "{headers}"
    );
    assert_api_key_header(headers, SECRET);
    assert_no_key_in_request_line(headers);

    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["config"]["encoding"], "LINEAR16");
    assert_eq!(json["config"]["sampleRateHertz"], 16_000);
    assert_eq!(json["config"]["languageCode"], "fr-FR");
    assert_eq!(json["config"]["enableAutomaticPunctuation"], true);
    let audio = base64_decode(json["audio"]["content"].as_str().unwrap()).expect("audio");
    let samples = decode_raw_s16le(&audio);
    assert_eq!(samples, vec![0, 16384, -16384]);
}

#[test]
fn cloud_stt_empty_results_is_empty_transcript() {
    let server = MockServer::start(vec![Some(MockResponse::json(200, r#"{"results":[]}"#))]);
    let mut stt = GoogleCloudStt::new(cloud_stt_config(&server));
    assert_eq!(stt.transcribe(&[0.1], "pl").expect("pusta"), "");
}

// ---------------------------------------------------------------------------
// Google Cloud TTS
// ---------------------------------------------------------------------------

#[test]
fn cloud_tts_decodes_raw_s16le_at_pipeline_rate() {
    let raw = raw_s16le(&[0, 16_384, -16_384, 32_767]);
    let response = serde_json::json!({ "audioContent": base64_encode(&raw) });
    let server = MockServer::start(vec![Some(MockResponse::json(200, &response.to_string()))]);
    let mut tts = GoogleCloudTts::new(cloud_tts_config(&server));
    let samples = tts.synthesize("Witaj", "pl").expect("synteza");
    assert_eq!(samples.len(), 4);
    assert!((samples[1] - 0.5).abs() < 1e-3);
    assert!((samples[2] + 0.5).abs() < 1e-3);

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /v1/text:synthesize HTTP/1.1"),
        "{headers}"
    );
    assert_api_key_header(headers, SECRET);
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["voice"]["languageCode"], "pl-PL");
    assert_eq!(json["voice"]["name"], "pl-PL-Wavenet-A");
    assert_eq!(json["audioConfig"]["audioEncoding"], "LINEAR16");
    assert_eq!(json["audioConfig"]["sampleRateHertz"], 16_000);
}

#[test]
fn cloud_tts_resamples_wav_from_24khz_to_16khz() {
    let audio = Mono {
        sample_rate: 24_000,
        samples: (0..2400).map(|n| 0.4 * (n as f32 * 0.05).sin()).collect(),
    };
    let wav = broadcaster::wav::encode_pcm16_mono(&audio);
    let response = serde_json::json!({ "audioContent": base64_encode(&wav) });
    let server = MockServer::start(vec![Some(MockResponse::json(200, &response.to_string()))]);
    let mut tts = GoogleCloudTts::new(cloud_tts_config(&server));
    let samples = tts.synthesize("Witaj", "pl").expect("synteza");
    assert!(
        (samples.len() as i64 - 1600).abs() <= 2,
        "długość {}",
        samples.len()
    );
    assert!(samples.iter().all(|sample| sample.is_finite()));
}

#[test]
fn cloud_tts_splits_long_text_by_sentences() {
    let first = format!("{}.", "a".repeat(2499));
    let second = format!("{}.", "b".repeat(2499));
    let text = format!("{first} {second}");
    assert!(text.len() > 4000);

    let chunks = split_text_chunks(&text, 4000);
    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0], first);
    assert_eq!(chunks[1].trim(), second);

    let raw = raw_s16le(&[100, 200]);
    let response = serde_json::json!({ "audioContent": base64_encode(&raw) });
    let server = MockServer::start(vec![
        Some(MockResponse::json(200, &response.to_string())),
        Some(MockResponse::json(200, &response.to_string())),
    ]);
    let mut tts = GoogleCloudTts::new(cloud_tts_config(&server));
    let samples = tts.synthesize(&text, "pl").expect("synteza");
    assert_eq!(samples.len(), 4);
    assert_eq!(server.connections(), 2);

    let requests = server.requests();
    let bodies: Vec<serde_json::Value> = requests
        .iter()
        .map(|(_, body)| serde_json::from_slice(body).expect("JSON żądania"))
        .collect();
    assert_eq!(bodies[0]["input"]["text"], first.as_str());
    assert_eq!(bodies[1]["input"]["text"].as_str().unwrap().trim(), second);
}

#[test]
fn cloud_tts_empty_response_is_error() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"audioContent":""}"#,
    ))]);
    let mut tts = GoogleCloudTts::new(cloud_tts_config(&server));
    assert!(matches!(
        tts.synthesize("Witaj", "pl"),
        Err(EngineError::Failed(_))
    ));

    let server = MockServer::start(vec![Some(MockResponse::json(200, "{}"))]);
    let mut tts = GoogleCloudTts::new(cloud_tts_config(&server));
    assert!(matches!(
        tts.synthesize("Witaj", "pl"),
        Err(EngineError::Failed(_))
    ));
}

// ---------------------------------------------------------------------------
// Gemini API
// ---------------------------------------------------------------------------

const GEMINI_STT_RESPONSE: &str =
    r#"{"candidates":[{"content":{"parts":[{"text":"Transkrypcja"}]}}]}"#;

#[test]
fn gemini_stt_sends_wav_inline_data() {
    let server = MockServer::start(vec![Some(MockResponse::json(200, GEMINI_STT_RESPONSE))]);
    let mut stt = GeminiStt::new(gemini_config(&server));
    let text = stt.transcribe(&[0.0, 0.25], "pl").expect("transkrypcja");
    assert_eq!(text, "Transkrypcja");

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    let (headers, body) = &requests[0];
    assert!(
        headers.starts_with("POST /v1beta/models/gemini-2.5-flash:generateContent HTTP/1.1"),
        "{headers}"
    );
    assert_api_key_header(headers, SECRET);
    assert_no_key_in_request_line(headers);

    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    let parts = json["contents"][0]["parts"].as_array().expect("parts");
    let inline = parts
        .iter()
        .find_map(|part| part.get("inlineData"))
        .expect("inlineData");
    assert_eq!(inline["mimeType"], "audio/wav");
    let wav = base64_decode(inline["data"].as_str().unwrap()).expect("WAV");
    let parsed = broadcaster::wav::parse_pcm16_mono(&wav).expect("WAV w żądaniu");
    assert_eq!(parsed.sample_rate, SAMPLE_RATE);
    assert_eq!(parsed.samples.len(), 2);
    let prompt = parts
        .iter()
        .find_map(|part| part.get("text"))
        .and_then(serde_json::Value::as_str)
        .expect("prompt");
    assert!(prompt.contains("pl"), "{prompt}");
}

#[test]
fn gemini_translator_includes_glossary() {
    let server = MockServer::start(vec![Some(MockResponse::json(
        200,
        r#"{"candidates":[{"content":{"parts":[{"text":"Dzień dobry"}]}}]}"#,
    ))]);
    let mut translator = GeminiTranslator::new(GeminiConfig {
        glossary: Some("Msza: Mass".into()),
        ..gemini_config(&server)
    });
    let translated = translator
        .translate("Bonjour", "fr", "pl")
        .expect("tłumaczenie");
    assert_eq!(translated, "Dzień dobry");

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert_api_key_header(headers, SECRET);
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    let prompt = json["contents"][0]["parts"][0]["text"]
        .as_str()
        .expect("prompt");
    assert!(prompt.contains("fr") && prompt.contains("pl"), "{prompt}");
    assert!(prompt.contains("Msza: Mass"), "{prompt}");
    assert!(prompt.contains("Bonjour"), "{prompt}");
}

#[test]
fn gemini_tts_decodes_24khz_pcm_and_resamples() {
    let raw = raw_s16le(&vec![1000_i16; 2400]);
    let response = serde_json::json!({
        "candidates": [{ "content": { "parts": [{ "inlineData": {
            "mimeType": "audio/pcm;rate=24000",
            "data": base64_encode(&raw),
        }}]}}],
    });
    let server = MockServer::start(vec![Some(MockResponse::json(200, &response.to_string()))]);
    let mut tts = GeminiTts::new(gemini_config(&server));
    let samples = tts.synthesize("Witaj", "pl").expect("synteza");
    assert!(
        (samples.len() as i64 - 1600).abs() <= 2,
        "długość {}",
        samples.len()
    );
    assert!(samples.iter().all(|sample| sample.is_finite()));

    let requests = server.requests();
    let (headers, body) = &requests[0];
    assert_api_key_header(headers, SECRET);
    let json: serde_json::Value = serde_json::from_slice(body).expect("JSON żądania");
    assert_eq!(json["generationConfig"]["responseModalities"][0], "AUDIO");
    assert_eq!(
        json["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"],
        "Kore"
    );
}

#[test]
fn gemini_empty_response_is_error() {
    let server = MockServer::start(vec![Some(MockResponse::json(200, r#"{"candidates":[]}"#))]);
    let mut tts = GeminiTts::new(gemini_config(&server));
    assert!(matches!(
        tts.synthesize("Witaj", "pl"),
        Err(EngineError::Failed(_))
    ));

    let server = MockServer::start(vec![Some(MockResponse::json(200, r#"{"candidates":[]}"#))]);
    let mut stt = GeminiStt::new(gemini_config(&server));
    assert!(matches!(
        stt.transcribe(&[0.1], "pl"),
        Err(EngineError::Failed(_))
    ));
}

// ---------------------------------------------------------------------------
// Błędy HTTP, ponowienia, limit czasu, brak klucza
// ---------------------------------------------------------------------------

#[test]
fn http_401_and_403_do_not_retry() {
    for status in [401, 403] {
        let server = MockServer::start(vec![Some(MockResponse::json(status, "{}"))]);
        let mut stt = GoogleCloudStt::new(cloud_stt_config(&server));
        let error = stt.transcribe(&[0.1], "pl").unwrap_err();
        assert_eq!(
            error,
            EngineError::Unavailable("nieprawidłowy klucz API".into())
        );
        assert_eq!(server.settled_connections(), 1, "status {status}");
        let text = format!("{error} {error:?}");
        assert!(!text.contains(SECRET), "wyciek klucza: {text}");
    }
}

#[test]
fn http_429_and_500_retry_then_succeed() {
    for status in [429, 500] {
        let server = MockServer::start(vec![
            Some(MockResponse::json(status, "{}")),
            Some(MockResponse::json(200, GEMINI_STT_RESPONSE)),
        ]);
        let mut stt = GeminiStt::new(gemini_config(&server));
        assert_eq!(
            stt.transcribe(&[0.1], "pl").expect("ponowienie"),
            "Transkrypcja"
        );
        assert_eq!(server.connections(), 2, "status {status}");
    }
}

#[test]
fn retries_exhausted_is_unavailable() {
    let server = MockServer::start(vec![
        Some(MockResponse::json(500, "{}")),
        Some(MockResponse::json(500, "{}")),
    ]);
    let mut stt = GoogleCloudStt::new(cloud_stt_config(&server));
    assert_eq!(
        stt.transcribe(&[0.1], "pl").unwrap_err(),
        EngineError::Unavailable("błąd HTTP 500".into())
    );
    assert_eq!(server.connections(), 2);
}

#[test]
fn timeout_maps_to_engine_timeout() {
    let server = MockServer::start(vec![None]);
    let mut stt = GoogleCloudStt::new(GoogleCloudSttConfig {
        timeout: Duration::from_millis(100),
        ..cloud_stt_config(&server)
    });
    assert_eq!(
        stt.transcribe(&[0.1], "pl").unwrap_err(),
        EngineError::Timeout
    );
}

#[test]
fn empty_api_key_fails_without_network_call() {
    let server = MockServer::start(vec![]);
    for engine in [
        &mut GoogleCloudStt::new(GoogleCloudSttConfig {
            api_key: ApiKey::new(""),
            ..cloud_stt_config(&server)
        }) as &mut dyn Stt,
        &mut GeminiStt::new(GeminiConfig {
            api_key: ApiKey::new(""),
            ..gemini_config(&server)
        }) as &mut dyn Stt,
    ] {
        assert_eq!(
            engine.transcribe(&[0.1], "pl").unwrap_err(),
            EngineError::Unavailable("brak klucza API".into())
        );
    }
    let mut translator = GeminiTranslator::new(GeminiConfig {
        api_key: ApiKey::new(""),
        ..gemini_config(&server)
    });
    assert_eq!(
        translator.translate("Bonjour", "fr", "pl").unwrap_err(),
        EngineError::Unavailable("brak klucza API".into())
    );
    let mut tts = GoogleCloudTts::new(GoogleCloudTtsConfig {
        api_key: ApiKey::new(""),
        ..cloud_tts_config(&server)
    });
    assert_eq!(
        tts.synthesize("Witaj", "pl").unwrap_err(),
        EngineError::Unavailable("brak klucza API".into())
    );
    assert_eq!(server.settled_connections(), 0);
}

// ---------------------------------------------------------------------------
// Debug bez wycieku klucza
// ---------------------------------------------------------------------------

#[test]
fn debug_of_configs_and_adapters_redacts_api_key() {
    let server = MockServer::start(vec![]);
    let outputs = vec![
        format!("{:?}", cloud_stt_config(&server)),
        format!("{:?}", cloud_tts_config(&server)),
        format!("{:?}", gemini_config(&server)),
        format!("{:?}", GoogleCloudStt::new(cloud_stt_config(&server))),
        format!("{:?}", GoogleCloudTts::new(cloud_tts_config(&server))),
        format!("{:?}", GeminiStt::new(gemini_config(&server))),
        format!("{:?}", GeminiTranslator::new(gemini_config(&server))),
        format!("{:?}", GeminiTts::new(gemini_config(&server))),
    ];
    for output in outputs {
        assert!(output.contains("[REDACTED]"), "brak redakcji: {output}");
        assert!(!output.contains(SECRET), "wyciek klucza: {output}");
    }
    assert_eq!(server.settled_connections(), 0);
}

// ---------------------------------------------------------------------------
// Potok
// ---------------------------------------------------------------------------

/// Ton o zadanej amplitudzie (jak w testach potoku).
fn tone(seconds: f32, rms: f32) -> Vec<f32> {
    let n = (seconds * SAMPLE_RATE as f32) as usize;
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..n).map(|i| (i as f32 / 7.0).sin() * amplitude).collect()
}

#[test]
fn pipeline_cloud_stt_gemini_mt_cloud_tts_to_memory_sink() {
    let tts_raw = raw_s16le(&vec![500_i16; 320]);
    let server = MockServer::start(vec![
        Some(MockResponse::json(
            200,
            r#"{"results":[{"alternatives":[{"transcript":"Bonjour"}]}]}"#,
        )),
        Some(MockResponse::json(
            200,
            r#"{"candidates":[{"content":{"parts":[{"text":"Dzień dobry"}]}}]}"#,
        )),
        Some(MockResponse::json(
            200,
            &serde_json::json!({ "audioContent": base64_encode(&tts_raw) }).to_string(),
        )),
    ]);
    let engines = Engines {
        mode: Mode::Online,
        stt: Box::new(GoogleCloudStt::new(cloud_stt_config(&server))),
        translator: Box::new(GeminiTranslator::new(gemini_config(&server))),
        tts: Box::new(GoogleCloudTts::new(cloud_tts_config(&server))),
    };
    let mut pipeline = Pipeline::new(
        engines,
        MemorySink::default(),
        Languages {
            source: "fr".into(),
            target: "pl".into(),
        },
        Vad::default(),
        4,
    );
    let mut audio = tone(1.0, 0.08);
    audio.extend(tone(0.7, 0.001));
    pipeline.push_audio(&audio);

    let Step::Sent(utterance) = pipeline.process_next() else {
        panic!("oczekiwano wysłanej wypowiedzi")
    };
    assert_eq!(utterance.mode, Mode::Online);
    assert_eq!(utterance.source_text, "Bonjour");
    assert_eq!(utterance.translated_text, "Dzień dobry");
    assert_eq!(pipeline.sink().chunks.len(), 1);
    assert_eq!(pipeline.sink().chunks[0].len(), 320);
    assert_eq!(server.connections(), 3);
}

// ---------------------------------------------------------------------------
// Testy z prawdziwymi API (tylko lokalnie, klucze wyłącznie z env)
// ---------------------------------------------------------------------------

#[test]
#[ignore = "wymaga GOOGLE_CLOUD_API_KEY i sieci"]
fn live_google_cloud_stt_and_tts() {
    let Some(key) = std::env::var_os("GOOGLE_CLOUD_API_KEY") else {
        return;
    };
    if key.is_empty() {
        return;
    }
    let mut stt = GoogleCloudStt::new(GoogleCloudSttConfig::from_env());
    let mut audio = tone(0.5, 0.08);
    audio.extend(tone(0.5, 0.001));
    let transcript = stt.transcribe(&audio, "pl").expect("STT Google Cloud");
    let _ = transcript;

    let mut tts = GoogleCloudTts::new(GoogleCloudTtsConfig::from_env());
    let samples = tts
        .synthesize("Witaj świecie", "pl")
        .expect("TTS Google Cloud");
    assert!(!samples.is_empty());
}

#[test]
#[ignore = "wymaga GEMINI_API_KEY i sieci"]
fn live_gemini_mt_and_tts() {
    let Some(key) = std::env::var_os("GEMINI_API_KEY") else {
        return;
    };
    if key.is_empty() {
        return;
    }
    let mut translator = GeminiTranslator::new(GeminiConfig::mt_from_env());
    let translated = translator
        .translate("Bonjour", "fr", "pl")
        .expect("MT Gemini");
    assert!(!translated.trim().is_empty());

    let mut tts = GeminiTts::new(GeminiConfig::tts_from_env());
    let samples = tts.synthesize("Witaj", "pl").expect("TTS Gemini");
    assert!(!samples.is_empty());
}

/// Regresja: `https://` (prawdziwe API Gemini) nie może panikować przy braku
/// dostawcy TLS — nieudany handshake to zwykły błąd silnika.
#[test]
fn gemini_https_request_fails_cleanly_instead_of_panicking() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let addr = listener.local_addr().expect("addr");
    thread::spawn(move || {
        for stream in listener.incoming().take(4) {
            drop(stream);
        }
    });
    let mut translator = GeminiTranslator::new(GeminiConfig {
        base_url: format!("https://{addr}"),
        api_key: ApiKey::new("test-key"),
        model: "gemini-test".into(),
        voice_name: String::new(),
        glossary: None,
        timeout: Duration::from_secs(2),
        max_retries: 0,
    });
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        translator.translate("Pan z wami", "pl", "en")
    }));
    let result = result.expect("żądanie https nie może panikować");
    assert!(result.is_err(), "oczekiwany błąd sieci, jest {result:?}");
}
