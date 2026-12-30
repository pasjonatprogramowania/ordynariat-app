//! Testy lokalnych adapterów silników (#612, ADR-0116): atrapa HTTP na TcpListener, bez sieci.

use broadcaster::local_adapters;
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use broadcaster::session_log;
use broadcaster::wav;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::thread::{self, JoinHandle};
use std::time::Duration;

/// Portu 1 system nie przydziela testom, więc nikt na nim nie odpowie.
const DEAD_ADDRESS: &str = "127.0.0.1:1";

/// Atrapa serwera HTTP: jedno żądanie, odpowiedź z podanego handlera.
fn serve_once(
    responder: impl FnOnce(&[u8]) -> (u16, &'static str, Vec<u8>) + Send + 'static,
) -> (String, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let request = read_request(&mut stream);
        let (status, content_type, body) = responder(&request);
        let reason = match status {
            200 => "OK",
            503 => "Service Unavailable",
            _ => "Error",
        };
        let head = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(&body);
        let _ = stream.flush();
    });
    (format!("http://{address}"), handle)
}

fn read_request(stream: &mut TcpStream) -> Vec<u8> {
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut data = Vec::new();
    let mut buffer = [0u8; 1024];
    loop {
        if let Some(end) = find_headers_end(&data) {
            let headers = String::from_utf8_lossy(&data[..end]).to_ascii_lowercase();
            let content_length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length:"))
                .and_then(|value| value.trim().parse().ok())
                .unwrap_or(0);
            let total = end + 4 + content_length;
            while data.len() < total {
                match stream.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => data.extend_from_slice(&buffer[..read]),
                }
            }
            return data;
        }
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => return data,
            Ok(read) => data.extend_from_slice(&buffer[..read]),
        }
    }
}

fn find_headers_end(data: &[u8]) -> Option<usize> {
    data.windows(4).position(|window| window == b"\r\n\r\n")
}

fn request_body(request: &[u8]) -> &[u8] {
    let end = find_headers_end(request).unwrap();
    &request[end + 4..]
}

/// Wypakowuje część WAV z ciała multipart (nagłówek RIFF podaje długość).
fn multipart_wav(body: &[u8]) -> wav::Mono {
    let start = body.windows(4).position(|w| w == b"RIFF").expect("WAV");
    let len = u32::from_le_bytes(body[start + 4..start + 8].try_into().unwrap()) as usize + 8;
    wav::parse_pcm16_mono(&body[start..start + len]).unwrap()
}

fn config(base_url: &str, timeout: Duration) -> local_adapters::LocalEndpointConfig {
    local_adapters::LocalEndpointConfig {
        base_url: base_url.to_string(),
        timeout,
    }
}

#[test]
fn whisper_server_transcribes_wav_multipart_and_handles_empty_speech() {
    let check = |request: &[u8]| {
        let head = String::from_utf8_lossy(request).to_ascii_lowercase();
        assert!(head.starts_with("post /inference"), "{head}");
        assert!(head.contains("multipart/form-data; boundary="), "{head}");
        let body = request_body(request);
        let text = String::from_utf8_lossy(body);
        assert!(text.contains("name=\"language\""), "{text}");
        assert!(text.contains("name=\"response_format\""), "{text}");
        assert!(
            text.contains("name=\"file\"; filename=\"audio.wav\""),
            "{text}"
        );
        let audio = multipart_wav(body);
        assert_eq!(audio.sample_rate, 16_000);
        assert_eq!(audio.samples.len(), 160);
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    // Najpierw wykrycie języka, potem rozpoznanie.
    let handle = thread::spawn(move || {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            check(&read_request(&mut stream));
            let body = r#"{"text":"witaj"}"#;
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    let mut stt = local_adapters::WhisperServerStt::new(config(&url, Duration::from_secs(2)));
    assert_eq!(stt.transcribe(&[0.5; 160], "pl"), Ok("witaj".to_string()));
    handle.join().unwrap();

    let (mut stt, handle) = whisper_answering(&[""]);
    assert_eq!(stt.transcribe(&[], "pl"), Ok(String::new()));
    assert_eq!(handle.join().unwrap(), [0]);
}

/// Odpowiada na kolejne żądania adaptera Whispera: wykrycie języka dostaje następne szanse
/// z `languages` (po ostatnich zostają one same), rozpoznanie następną odpowiedź z `answers`.
/// Oddaje język i liczbę próbek z każdego żądania rozpoznania.
///
/// Szanse języków przy rozpoznaniu oddaje tylko wtedy, gdy żądanie ich nie wyłącza, jak serwer.
fn whisper_server(
    languages: Vec<serde_json::Value>,
    answers: Vec<String>,
) -> (String, JoinHandle<Vec<(String, usize)>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = thread::spawn(move || {
        let mut languages = languages.into_iter().peekable();
        let mut asked = Vec::new();
        while asked.len() < answers.len() {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            let text = String::from_utf8_lossy(request_body(&request)).into_owned();
            let body = if text.contains("name=\"detect_language\"") {
                let chances = languages.next().unwrap();
                if languages.peek().is_none() {
                    languages = vec![chances.clone()].into_iter().peekable();
                }
                serde_json::json!({ "text": "", "language_probabilities": chances }).to_string()
            } else {
                let after = text.split("name=\"language\"\r\n\r\n").nth(1).unwrap();
                asked.push((
                    after.lines().next().unwrap().to_string(),
                    multipart_wav(request_body(&request)).samples.len(),
                ));
                let answer = answers[asked.len() - 1].clone();
                match serde_json::from_str::<serde_json::Value>(&answer) {
                    Ok(mut full) if text.contains("name=\"no_language_probabilities\"") => {
                        full.as_object_mut()
                            .unwrap()
                            .remove("language_probabilities");
                        full.to_string()
                    }
                    _ => answer,
                }
            };
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
        asked
    });
    (url, handle)
}

/// Adapter Whispera z atrapą serwera [`whisper_server`].
fn whisper(
    languages: Vec<serde_json::Value>,
    answers: Vec<String>,
) -> (
    local_adapters::WhisperServerStt,
    JoinHandle<Vec<(String, usize)>>,
) {
    let (url, handle) = whisper_server(languages, answers);
    let stt = local_adapters::WhisperServerStt::new(config(&url, Duration::from_secs(2)));
    (stt, handle)
}

/// Adapter Whispera na francuskiej mszy: kolejne odpowiedzi z `texts` i liczba próbek
/// w każdym żądaniu rozpoznania.
fn whisper_answering(texts: &[&str]) -> (local_adapters::WhisperServerStt, JoinHandle<Vec<usize>>) {
    let texts = texts
        .iter()
        .map(|text| format!("{{\"text\":\"{text}\"}}"))
        .collect();
    let (stt, handle) = whisper(vec![serde_json::json!({ "fr": 1.0 })], texts);
    let samples = move || {
        let asked = handle.join().unwrap();
        asked.into_iter().map(|(_, samples)| samples).collect()
    };
    (stt, thread::spawn(samples))
}

/// W jakim języku rozpoznawany jest fragment na mszy francuskiej przy takich szansach.
fn language_used(chances: serde_json::Value) -> String {
    let (mut stt, handle) = whisper(vec![chances], vec![r#"{"text":"x"}"#.to_string()]);
    stt.transcribe(&[0.1; 160], "fr").unwrap();
    handle.join().unwrap().remove(0).0
}

#[test]
fn whisper_hears_italian_and_latin_in_a_french_mass() {
    assert_eq!(
        language_used(serde_json::json!({ "it": 0.9, "fr": 0.05 })),
        "it"
    );
    assert_eq!(
        language_used(serde_json::json!({ "la": 0.9, "fr": 0.05 })),
        "la"
    );
}

#[test]
fn an_unsure_or_unexpected_language_falls_back_to_the_language_of_the_mass() {
    assert_eq!(
        language_used(serde_json::json!({ "en": 0.5, "fr": 0.3 })),
        "fr"
    );
    assert_eq!(
        language_used(serde_json::json!({ "ro": 0.6, "fr": 0.1 })),
        "fr"
    );
    assert_eq!(language_used(serde_json::json!({})), "fr");
}

/// Odpowiedź `llama-server` z Cohere Nano: tekst i pewność (`logprob`) każdego słowa.
fn heard(text: &str, logprobs: &[f32]) -> serde_json::Value {
    let words: Vec<_> = logprobs
        .iter()
        .map(|logprob| serde_json::json!({ "token": "x", "logprob": logprob }))
        .collect();
    serde_json::json!({
        "choices": [{ "message": { "content": text }, "logprobs": { "content": words } }]
    })
}

/// Adapter silnika, który od startu liczy na procesorze. Atrapa oddaje kolejne odpowiedzi
/// i zapamiętuje polecenie z każdego żądania.
fn on_processor(
    answers: Vec<serde_json::Value>,
) -> (
    local_adapters::LocalEngines,
    local_adapters::WhisperServerStt,
    JoinHandle<Vec<String>>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = thread::spawn(move || {
        let answer = |body: serde_json::Value| {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            let head = String::from_utf8_lossy(&request).to_ascii_lowercase();
            assert!(head.starts_with("post /v1/chat/completions"), "{head}");
            let asked: serde_json::Value = serde_json::from_slice(request_body(&request)).unwrap();
            assert_eq!(asked["logprobs"], true);
            assert_eq!(asked["temperature"], 0.0);
            let audio = &asked["messages"][1]["content"][0];
            assert_eq!(audio["type"], "input_audio");
            assert_eq!(audio["input_audio"]["format"], "wav");
            // "RIFF" w base64.
            let data = audio["input_audio"]["data"].as_str().unwrap();
            assert!(data.starts_with("UklGR"), "{data}");
            let body = body.to_string();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            asked["messages"][0]["content"]
                .as_str()
                .unwrap()
                .to_string()
        };
        answers.into_iter().map(answer).collect()
    });
    let (binary, args) = long_running_sidecar();
    let command = local_adapters::EngineCommand {
        name: "stt",
        binary,
        args,
        port,
    };
    let mut engines = local_adapters::LocalEngines::launch(
        vec![command.clone()],
        local_adapters::WaitPolicy::default(),
        &std::sync::atomic::AtomicBool::new(false),
        &mut |_, _, _| Ok(()),
    )
    .unwrap();
    let plan = local_adapters::RestartPlan {
        on_gpu: None,
        on_cpu: command,
        moved_to_cpu: true,
    };
    engines.set_restart("stt", plan);
    let stt = local_adapters::WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    (engines, stt, handle)
}

/// Co usłyszy program na francuskiej mszy i o co zapyta (ADR-0160).
fn heard_on_processor(answers: Vec<serde_json::Value>) -> (String, Vec<String>) {
    let (_engines, mut stt, handle) = on_processor(answers);
    let text = stt.transcribe(&[0.1; 160], "fr").unwrap();
    (text, handle.join().unwrap())
}

const FRENCH: &str = "<|clean|><|fr|>";
const ITALIAN: &str = "<|clean|><|it|>";

#[test]
fn processor_asks_once_when_it_is_sure() {
    let (text, asked) = heard_on_processor(vec![heard("Prions le Seigneur", &[-0.02, -0.17])]);
    assert_eq!(text, "Prions le Seigneur");
    assert_eq!(asked, [FRENCH], "średnia -0,095 wystarcza");
}

#[test]
fn processor_takes_italian_only_when_it_is_clearly_surer() {
    let unsure = || heard("Mistero de la fede", &[-0.17]);
    let (text, asked) = heard_on_processor(vec![unsure(), heard("Mistero della fede", &[-0.13])]);
    assert_eq!(text, "Mistero della fede");
    assert_eq!(asked, [FRENCH, ITALIAN]);

    let (text, _) = heard_on_processor(vec![unsure(), heard("Mistero della fede", &[-0.15])]);
    assert_eq!(text, "Mistero de la fede", "przewaga 0,02 to za mało");
}

/// Drugie pytanie nie może zabrać zdania, które już jest po francusku.
#[test]
fn processor_keeps_the_french_words_when_the_second_question_gives_nothing() {
    let french = || heard("Prions le Seigneur", &[-0.15]);
    let bare = serde_json::json!({ "choices": [{ "message": { "content": "Preghiamo" } }] });
    let null = serde_json::json!({
        "choices": [{ "message": { "content": null }, "logprobs": { "content": null } }]
    });
    let broken = serde_json::json!({ "error": "x" });
    for second in [heard("", &[]), heard("", &[-0.01]), bare, null, broken] {
        let (text, asked) = heard_on_processor(vec![french(), second.clone()]);
        assert_eq!(text, "Prions le Seigneur", "{second}");
        assert_eq!(asked, [FRENCH, ITALIAN]);
    }
}

#[test]
fn processor_drops_words_the_model_is_not_sure_of() {
    let text = |certainty: f32| {
        let answers = vec![heard("Salut", &[certainty]), heard("Saluto", &[-0.9])];
        heard_on_processor(answers).0
    };
    let folder = std::env::temp_dir().join(format!("nadawca-niepewne-{}", std::process::id()));
    session_log::start(Some(&folder), "sesja", serde_json::json!({})).unwrap();
    assert_eq!(text(-0.36), "");
    assert_eq!(text(-0.34), "Salut");
    session_log::stop();
    let log = std::fs::read_to_string(folder.join("sesja.jsonl")).unwrap();
    let dropped: Vec<_> = log
        .lines()
        .filter(|line| line.contains("unsure_speech_dropped"))
        .collect();
    assert_eq!(dropped.len(), 1, "{log}");
    assert!(dropped[0].contains("Salut"), "{log}");
    let _ = std::fs::remove_dir_all(&folder);
}

#[test]
fn processor_survives_silence_and_an_answer_without_certainty() {
    let (text, asked) = heard_on_processor(vec![heard("", &[])]);
    assert_eq!((text.as_str(), asked.len()), ("", 1));
    let bare = serde_json::json!({ "choices": [{ "message": { "content": "Amen." } }] });
    let (text, asked) = heard_on_processor(vec![bare]);
    assert_eq!((text.as_str(), asked.len()), ("Amen.", 1));
}

/// Wspólny dźwięk dwóch języków Whisper zapisuje w pierwszym z nich: włoskie słowa
/// konsekracji wychodziły po francusku.
#[test]
fn a_fragment_in_another_language_is_recognised_alone() {
    let (mut stt, handle) = whisper(
        vec![
            serde_json::json!({ "fr": 1.0 }),
            serde_json::json!({ "it": 1.0 }),
        ],
        vec![
            r#"{"text":"Prions le Seigneur"}"#.to_string(),
            r#"{"text":"Prendete e mangiatene tutti"}"#.to_string(),
        ],
    );
    stt.transcribe(&[0.1; 160], "fr").unwrap();
    assert_eq!(
        stt.transcribe(&[0.1; 80], "fr").unwrap(),
        "Prendete e mangiatene tutti"
    );
    assert_eq!(
        handle.join().unwrap(),
        [("fr".to_string(), 160), ("it".to_string(), 80)]
    );
}

#[test]
fn whisper_segments_do_not_break_words() {
    let answer = serde_json::json!({
        "text": " la fid\nélité\n",
        "segments": [{ "text": " la fid" }, { "text": "élité" }],
        "language_probabilities": { "fr": 1.0 },
    });
    let (mut stt, _handle) = whisper(
        vec![answer["language_probabilities"].clone()],
        vec![answer.to_string()],
    );
    assert_eq!(
        stt.transcribe(&[0.1; 160], "fr").unwrap().trim(),
        "la fidélité"
    );
}

#[test]
fn whisper_hears_a_fragment_together_with_the_previous_one() {
    let (mut stt, handle) = whisper_answering(&[
        "des conditions d'existence",
        "des conditions d'existence dignes.",
        "dignes. Dans nos vies",
    ]);
    let mut hear = |samples: usize| stt.transcribe(&vec![0.1; samples], "fr").unwrap();
    assert_eq!(hear(160), "des conditions d'existence");
    assert_eq!(hear(80), "dignes.");
    assert_eq!(hear(40), "Dans nos vies");
    // Dokładamy tylko jeden poprzedni fragment, nie całą historię.
    assert_eq!(handle.join().unwrap(), [160, 240, 120]);
}

#[test]
fn whisper_repeats_the_fragment_alone_when_the_boundary_is_unclear() {
    let (mut stt, handle) = whisper_answering(&["Bonjour à tous", "Merci bien", "Merci"]);
    stt.transcribe(&[0.1; 160], "fr").unwrap();
    assert_eq!(stt.transcribe(&[0.1; 80], "fr").unwrap(), "Merci");
    assert_eq!(handle.join().unwrap(), [160, 240, 80]);
}

#[test]
fn whisper_error_on_the_joint_audio_does_not_lose_the_fragment() {
    // Zepsuta odpowiedź na wspólny dźwięk, dobra na sam fragment.
    let (mut stt, handle) = whisper_answering(&["Bonjour", "\"", "à tous"]);
    stt.transcribe(&[0.1; 160], "fr").unwrap();
    assert_eq!(stt.transcribe(&[0.1; 80], "fr").unwrap(), "à tous");
    assert_eq!(handle.join().unwrap(), [160, 240, 80]);
}

#[test]
fn whisper_ignores_a_previous_fragment_without_words() {
    let (mut stt, handle) = whisper_answering(&["♪", "Frères et sœurs"]);
    stt.transcribe(&[0.1; 160], "fr").unwrap();
    assert_eq!(stt.transcribe(&[0.1; 80], "fr").unwrap(), "Frères et sœurs");
    assert_eq!(handle.join().unwrap(), [160, 80]);
}

#[test]
fn llama_server_translates_via_chat_completions() {
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        assert!(head.starts_with("POST /v1/chat/completions"), "{head}");
        let body = String::from_utf8_lossy(request_body(request));
        assert!(body.contains("\"model\":\"tiny\""), "{body}");
        // Karta Hy-MT2: brak promptu systemowego, angielskie polecenie i pełna nazwa języka.
        // Polskie polecenie z kodem „en” zwracało polski tekst zamiast tłumaczenia.
        assert!(!body.contains("\"role\":\"system\""), "{body}");
        assert!(
            body.contains("Translate the following text into English."),
            "{body}"
        );
        assert!(body.contains("\"role\":\"user\""), "{body}");
        assert!(body.contains("Dzień dobry"), "{body}");
        (
            200,
            "application/json",
            br#"{"choices":[{"message":{"content":"Good morning"}}]}"#.to_vec(),
        )
    });
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    assert_eq!(
        translator.translate("Dzień dobry", "pl", "en"),
        Ok("Good morning".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_chat_request_limits_the_answer_to_256_tokens() {
    let (url, handle) = serve_once(|request| {
        let body: serde_json::Value = serde_json::from_slice(request_body(request)).unwrap();
        assert_eq!(body["max_tokens"], 256);
        (
            200,
            "application/json",
            br#"{"choices":[{"message":{"content":"Good morning"}}]}"#.to_vec(),
        )
    });
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    assert_eq!(
        translator.translate("Dzień dobry", "pl", "en"),
        Ok("Good morning".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_gets_church_terms_heard_in_the_sentence() {
    let (url, handle) = serve_once(|request| {
        let body: serde_json::Value = serde_json::from_slice(request_body(request)).unwrap();
        // Układ z karty Hy-MT2; po angielsku model 1,8B pomijał słowniczek (ADR-0130).
        assert_eq!(
            body["messages"][0]["content"].as_str().unwrap(),
            "参考下面的翻译：\nla salle commune 翻译成 gospodzie\n\n\
             将以下文本翻译为波兰语，注意只需要输出翻译后的结果，不要额外解释：\n\n\
             Pas de place dans la salle commune."
        );
        (
            200,
            "application/json",
            r#"{"choices":[{"message":{"content":"Nie było miejsca w gospodzie."}}]}"#
                .as_bytes()
                .to_vec(),
        )
    });
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    assert_eq!(
        translator.translate_with_context(
            "Pas de place dans la salle commune.",
            "fr",
            "pl",
            &["Elle mit au monde son fils.".to_string()],
        ),
        Ok("Nie było miejsca w gospodzie.".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_translates_only_the_current_sentence() {
    // Hy-MT2 1,8B tłumaczył poprzednie zdania zamiast bieżącego (ADR-0130).
    let (url, handle) = serve_once(|request| {
        let body = String::from_utf8_lossy(request_body(request));
        assert!(!body.contains("Poprzednie zdanie"), "{body}");
        assert!(body.contains("Dzień dobry"), "{body}");
        (
            200,
            "application/json",
            br#"{"choices":[{"message":{"content":"Good morning"}}]}"#.to_vec(),
        )
    });
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    assert_eq!(
        translator.translate_with_context(
            "Dzień dobry",
            "pl",
            "en",
            &["Poprzednie zdanie".to_string()],
        ),
        Ok("Good morning".to_string())
    );
    handle.join().unwrap();
}

/// Serwer odpowiadający kolejno na podane żądania, każde na osobnym połączeniu.
///
/// Na `/apply-template` odpowiada poza listą szablonem `[P]…[O]`, innym niż szablony obu modeli.
fn serve_each(
    answers: Vec<(&'static str, serde_json::Value)>,
) -> (String, JoinHandle<Vec<serde_json::Value>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        let mut bodies = Vec::new();
        let mut answers = answers.into_iter().peekable();
        while answers.peek().is_some() {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            let head = String::from_utf8_lossy(&request);
            let body: serde_json::Value = serde_json::from_slice(request_body(&request)).unwrap();
            let answer = if head.starts_with("POST /apply-template ") {
                let content = body["messages"][0]["content"].as_str().unwrap();
                serde_json::json!({ "prompt": format!("[P]{content}[O]") })
            } else {
                let (path, answer) = answers.next().unwrap();
                assert!(head.starts_with(&format!("POST {path} ")), "{head}");
                bodies.push(body);
                answer
            };
            let answer = answer.to_string();
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                answer.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(answer.as_bytes()).unwrap();
        }
        bodies
    });
    (format!("http://{address}"), handle)
}

fn chat_answer(text: &str) -> (&'static str, serde_json::Value) {
    (
        "/v1/chat/completions",
        serde_json::json!({ "choices": [{ "message": { "content": text } }] }),
    )
}

fn completion_answer(text: &str) -> (&'static str, serde_json::Value) {
    ("/completion", serde_json::json!({ "content": text }))
}

#[test]
fn llama_finishes_a_sentence_split_by_a_pause() {
    let (url, handle) = serve_each(vec![
        chat_answer("I jak nie myśleć dziś wieczorem."),
        completion_answer(" o tych, którzy mieszkają na ulicach,"),
        chat_answer("Bóg jest z nami."),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "Et comment ne pas penser ce soir".to_string();
    let second = "à ceux qui vivent dans la rue.".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    assert_eq!(
        translator.translate_with_context(&second, "fr", "pl", std::slice::from_ref(&first)),
        Ok("o tych, którzy mieszkają na ulicach,".to_string())
    );
    // Poprzednie zdanie skończyło się kropką, więc to jest już osobne.
    assert_eq!(
        translator.translate_with_context("Dieu est avec nous.", "fr", "pl", &[first, second]),
        Ok("Bóg jest z nami.".to_string())
    );
    let bodies = handle.join().unwrap();
    let prompt = bodies[1]["prompt"].as_str().unwrap();
    assert!(
        prompt.contains("Et comment ne pas penser ce soir à ceux qui vivent dans la rue."),
        "{prompt}"
    );
    assert!(
        prompt.ends_with("[O]I jak nie myśleć dziś wieczorem"),
        "{prompt}"
    );
}

#[test]
fn llama_translates_the_fragment_alone_when_nothing_was_added() {
    let (url, handle) = serve_each(vec![
        chat_answer("Porzucić"),
        completion_answer(" . "),
        chat_answer("Ludzkość."),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "abandonner".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    assert_eq!(
        translator.translate_with_context("l'humanité.", "fr", "pl", &[first]),
        Ok("Ludzkość.".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_finishes_a_sentence_split_into_three_parts() {
    let (url, handle) = serve_each(vec![
        chat_answer("Bóg chciał dzielić"),
        completion_answer(" nasz ludzki los,"),
        completion_answer(" w Betlejem."),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "Dieu a voulu partager".to_string();
    let second = "notre condition humaine".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    translator
        .translate_with_context(&second, "fr", "pl", std::slice::from_ref(&first))
        .unwrap();
    assert_eq!(
        translator.translate_with_context("à Bethléem.", "fr", "pl", &[first, second]),
        Ok("w Betlejem.".to_string())
    );
    let bodies = handle.join().unwrap();
    let prompt = bodies[2]["prompt"].as_str().unwrap();
    assert!(
        prompt.ends_with(
            "Dieu a voulu partager notre condition humaine à Bethléem.\
             [O]Bóg chciał dzielić nasz ludzki los"
        ),
        "{prompt}"
    );
}

#[test]
fn llama_translates_the_fragment_alone_when_finishing_fails() {
    let (url, handle) = serve_each(vec![
        chat_answer("Porzucić"),
        (
            "/completion",
            serde_json::json!({ "error": "zła odpowiedź" }),
        ),
        chat_answer("Ludzkość."),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "abandonner".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    assert_eq!(
        translator.translate_with_context("l'humanité.", "fr", "pl", &[first]),
        Ok("Ludzkość.".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_does_not_continue_over_a_fragment_that_was_lost() {
    let (url, handle) = serve_each(vec![
        chat_answer("Początek"),
        (
            "/completion",
            serde_json::json!({ "error": "zła odpowiedź" }),
        ),
        ("/v1/chat/completions", serde_json::json!({ "choices": [] })),
        chat_answer("Koniec."),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "Le début".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    assert!(
        translator
            .translate_with_context("la suite", "fr", "pl", std::slice::from_ref(&first))
            .is_err()
    );
    assert_eq!(
        translator.translate_with_context("et la fin.", "fr", "pl", &[first]),
        Ok("Koniec.".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_never_speaks_the_ending_of_a_word_already_said() {
    // Z próby na mszy: „przyszedł do nas” + „zego spotkania” (naszego spotkania).
    let (url, handle) = serve_each(vec![
        chat_answer("przyszedł do nas"),
        completion_answer("zego spotkania. Za chwilę"),
        chat_answer("Za chwilę"),
    ]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let first = "qui est venu à notre rencontre".to_string();
    translator
        .translate_with_context(&first, "fr", "pl", &[])
        .unwrap();
    assert_eq!(
        translator.translate_with_context("Dans quelques instants", "fr", "pl", &[first]),
        Ok("Za chwilę".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn llama_forgets_the_sentence_when_the_broadcast_was_paused() {
    let (url, handle) = serve_each(vec![chat_answer("Początek"), chat_answer("dalej")]);
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    translator
        .translate_with_context("Le début", "fr", "pl", &[])
        .unwrap();
    // Po pauzie potok oddaje pusty kontekst.
    assert_eq!(
        translator.translate_with_context("la suite", "fr", "pl", &[]),
        Ok("dalej".to_string())
    );
    handle.join().unwrap();
}

#[test]
fn codec_tts_server_synthesizes_wav_and_keeps_24k() {
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        assert!(head.starts_with("POST /v1/audio/speech"), "{head}");
        let body = String::from_utf8_lossy(request_body(request));
        assert!(body.contains("\"model\":\"tts\""), "{body}");
        // Chatterbox Multilingual oczekuje NFKD: litera i osobny znak diakrytyczny.
        assert!(
            body.contains("\"input\":\"[pl]czes\u{301}c\u{301}\""),
            "{body}"
        );
        assert!(body.contains("\"response_format\":\"wav\""), "{body}");
        assert!(
            body.contains("\"voice\":\"voice_0f4fe3e1042b9977\""),
            "polski głos: {body}"
        );
        let audio = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 24_000,
            samples: (0..48).map(|i| (i as f32 / 48.0) - 0.5).collect(),
        });
        (200, "audio/wav", audio)
    });
    let mut tts = local_adapters::CodecTtsServer::new(config(&url, Duration::from_secs(2)));
    let samples = tts.synthesize("Cześć", "pl").unwrap();
    assert_eq!(samples.len(), 48, "głos idzie bez przeliczania");
    assert!((samples[47] - 0.479).abs() < 0.001, "{}", samples[47]);
    handle.join().unwrap();
}

/// Odpowiedź serwera głosu z krótkim dźwiękiem.
fn speech_answer() -> (u16, &'static str, Vec<u8>) {
    let audio = wav::encode_pcm16_mono(&wav::Mono {
        sample_rate: 24_000,
        samples: vec![0.1; 48],
    });
    (200, "audio/wav", audio)
}

/// Polska próbka przeniosłaby polski akcent na inne języki (ADR-0150).
#[test]
fn other_languages_keep_the_voice_built_into_the_model() {
    let (url, handle) = serve_once(|request| {
        let body = String::from_utf8_lossy(request_body(request));
        assert!(!body.contains("\"voice\""), "{body}");
        speech_answer()
    });
    let mut tts = local_adapters::CodecTtsServer::new(config(&url, Duration::from_secs(2)));
    assert!(tts.synthesize("Hello", "en").is_ok());
    handle.join().unwrap();
}

/// Pomocnik: uruchamia lokalny serwer HTTP obsługujący kolejne odpowiedzi i zwraca (url, handle).
fn serve_sequence(
    replies: Vec<(u16, &'static str, Vec<u8>)>,
) -> (String, thread::JoinHandle<Vec<bool>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let handle = thread::spawn(move || {
        let mut asked_voice = Vec::with_capacity(replies.len());
        for (status, kind, body) in replies {
            let (mut stream, _) = listener.accept().unwrap();
            let request = read_request(&mut stream);
            let asked = String::from_utf8_lossy(request_body(&request)).contains("\"voice\"");
            asked_voice.push(asked);
            let head = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(&body).unwrap();
        }
        asked_voice
    });
    (url, handle)
}

/// Serwer bez profilu głosu odrzuca każde zdanie: mówi je wtedy głos wbudowany (ADR-0150).
#[test]
fn a_sentence_is_spoken_even_when_the_server_does_not_know_the_polish_voice() {
    let unknown_voice = br#"{"error":{"code":null,"message":"unknown voice 'voice_0f4fe3e1042b9977' (available: default)","param":"voice","type":"invalid_request_error"}}"#.to_vec();
    let (url, handle) = serve_sequence(vec![
        (400, "application/json", unknown_voice),
        speech_answer(),
        speech_answer(),
    ]);
    let mut tts = local_adapters::CodecTtsServer::new(config(&url, Duration::from_secs(2)));
    assert!(tts.synthesize("Pan z wami.", "pl").is_ok());
    assert!(tts.synthesize("I z duchem twoim.", "pl").is_ok());
    assert_eq!(
        handle.join().unwrap(),
        [true, false, false],
        "o nieznany głos pytamy tylko raz"
    );
}

/// Inne HTTP 400 (nie o braku głosu) ponawia zdanie, ale nie wyłącza polskiego głosu na stałe.
#[test]
fn unrelated_400_retries_once_without_disabling_the_polish_voice() {
    let (url, handle) = serve_sequence(vec![
        (400, "application/json", b"{}".to_vec()),
        speech_answer(),
        speech_answer(),
    ]);
    let mut tts = local_adapters::CodecTtsServer::new(config(&url, Duration::from_secs(2)));
    assert!(tts.synthesize("Pierwsze.", "pl").is_ok());
    assert!(tts.synthesize("Drugie.", "pl").is_ok());
    assert_eq!(
        handle.join().unwrap(),
        [true, false, true],
        "inne HTTP 400 nie powinno wyłączać polskiego głosu"
    );
}

/// Błąd ponowionej próby (HTTP 500 lub uszkodzony WAV) nie wyłącza polskiego głosu na stałe.
#[test]
fn failed_fallback_keeps_asking_for_the_polish_voice_and_500_does_not_retry() {
    let (url, handle) = serve_sequence(vec![
        (400, "application/json", b"{}".to_vec()),
        (500, "application/json", b"{}".to_vec()),
        (400, "application/json", b"{}".to_vec()),
        (200, "audio/wav", b"not-a-wav".to_vec()),
        (500, "application/json", b"{}".to_vec()),
    ]);
    let mut tts = local_adapters::CodecTtsServer::new(config(&url, Duration::from_secs(2)));
    assert!(tts.synthesize("Pierwsze.", "pl").is_err());
    assert!(tts.synthesize("Drugie.", "pl").is_err());
    assert!(tts.synthesize("Trzecie.", "pl").is_err());
    assert_eq!(
        handle.join().unwrap(),
        [true, false, true, false, true],
        "nieudany fallback nie wyłącza głosu, a HTTP 500 nie ponawia"
    );
}

#[test]
fn timeout_maps_to_engine_timeout() {
    let (url, handle) = serve_once(|_| {
        thread::sleep(Duration::from_millis(600));
        (
            200,
            "application/json",
            r#"{"text":"za późno"}"#.as_bytes().to_vec(),
        )
    });
    let mut stt = local_adapters::WhisperServerStt::new(config(&url, Duration::from_millis(150)));
    assert_eq!(stt.transcribe(&[0.1; 16], "pl"), Err(EngineError::Timeout));
    handle.join().unwrap();
}

#[test]
fn http_503_and_unreachable_map_to_unavailable() {
    let (url, handle) = serve_once(|_| (503, "text/plain", "przeciążony".as_bytes().to_vec()));
    let mut stt = local_adapters::WhisperServerStt::new(config(&url, Duration::from_secs(2)));
    assert!(matches!(
        stt.transcribe(&[0.0; 4], "pl"),
        Err(EngineError::Unavailable(_))
    ));
    handle.join().unwrap();

    // Windows zgłasza odmowę po ~2 s, więc limit czasu musi być dłuższy niż w teście timeoutu.
    let mut stt = local_adapters::WhisperServerStt::new(config(
        &format!("http://{DEAD_ADDRESS}"),
        Duration::from_secs(5),
    ));
    let result = stt.transcribe(&[0.0; 4], "pl");
    assert!(
        matches!(result, Err(EngineError::Unavailable(_))),
        "{result:?}"
    );
}

/// Karta z podaną wolną pamięcią; `None` w `free_mib` to karta, która jej nie podaje.
fn gpu(available: bool, free_mib: Option<u64>) -> local_adapters::GpuStatus {
    local_adapters::GpuStatus {
        available,
        name: available.then(|| "RTX".to_string()),
        reason: "test".to_string(),
        free_mib,
        shared_memory: false,
        integrated: None,
    }
}

/// Mac z układem Apple: karta bierze pamięć z RAM-u.
fn apple(free_mib: Option<u64>) -> local_adapters::GpuStatus {
    local_adapters::GpuStatus {
        shared_memory: true,
        ..gpu(true, free_mib)
    }
}

#[test]
fn a_mac_counts_the_memory_of_the_card_and_the_processor_together() {
    let plan = |free| local_adapters::Placement::for_gpu(&apple(free));
    let on_gpu = |free| {
        let plan = plan(free);
        [plan.stt_on_gpu, plan.tts_on_gpu, plan.mt_on_gpu]
    };
    let stt = cfg!(not(target_os = "linux"));
    // 16 GB, wolne 10 GB: jak dotąd wszystko na karcie i mały tłumacz.
    assert_eq!(on_gpu(Some(10_000)), [stt, true, true]);
    assert!(!plan(Some(10_000)).large_mt, "ADR-0142: na Macu mały model");
    assert_eq!(plan(Some(10_000)).check_ram(Some(10_000)), Ok(()));
    // 5 GB: podział z kartą potrzebuje 5,5 GB, sam procesor 4,1 GB.
    assert_eq!(on_gpu(Some(5_000)), [false; 3]);
    assert_eq!(plan(Some(5_000)).check_ram(Some(5_000)), Ok(()));
    // 8 GB, wolne 4 GB: nie mieści się żaden podział.
    assert_eq!(on_gpu(Some(4_096)), [false; 3]);
    let error = plan(Some(4_096)).check_ram(Some(4_096)).unwrap_err();
    assert!(error.to_string().contains("tryb online"), "{error}");
    // Nieznana pamięć to nie brak limitu.
    assert_eq!(on_gpu(None), [false; 3]);
    // Pamięć mogła zniknąć między podziałem a startem.
    assert!(plan(Some(10_000)).check_ram(Some(3_000)).is_err());
}

#[test]
fn engines_take_the_card_only_while_its_free_memory_lasts() {
    let on_gpu = |available, free| {
        let plan = local_adapters::Placement::for_gpu(&gpu(available, free));
        [plan.stt_on_gpu, plan.tts_on_gpu, plan.mt_on_gpu]
    };
    // Linux: rozpoznawanie zawsze na procesorze, bo tak zbudowano tamtejsze wydanie.
    let stt = cfg!(not(target_os = "linux"));
    assert_eq!(on_gpu(false, None), [false; 3], "brak karty");
    assert_eq!(on_gpu(false, Some(8000)), [false; 3], "karta z błędem");
    assert_eq!(on_gpu(true, Some(900)), [false; 3], "karta zajęta");
    assert_eq!(on_gpu(true, Some(1900)), [false; 3], "2 GB: brak zapasu");
    assert_eq!(on_gpu(true, Some(3700)), [stt, !stt, false], "4 GB");
    assert_eq!(on_gpu(true, Some(5500)), [stt, true, !stt], "6 GB");
    assert_eq!(on_gpu(true, Some(7200)), [stt, true, true], "8 GB");
    assert_eq!(on_gpu(true, None), [stt, true, true], "brak odczytu");
}

#[test]
fn the_larger_translator_runs_only_next_to_the_voice_on_the_card() {
    // Linux: rozpoznawanie jest na procesorze, więc karta ma o 1000 MiB więcej miejsca.
    let stt = if cfg!(target_os = "linux") { 1_000 } else { 0 };
    let large = |available, free: Option<u64>| {
        let free = free.map(|free| free - stt);
        local_adapters::Placement::for_gpu(&gpu(available, free)).large_mt
    };
    assert!(!large(false, Some(8000)), "brak karty");
    assert!(
        !large(true, Some(6400)),
        "karta 8 GB zajęta przez inne programy"
    );
    // Tyle zostawia Windows na karcie 8 GB; trzy silniki zajęły w próbie do 7087 MiB.
    assert!(large(true, Some(7300)), "wolna karta 8 GB");
    assert!(!large(true, Some(7100)), "bez zapasu");
    assert!(!large(true, None), "nieznana wolna pamięć");
}

#[test]
fn start_is_refused_only_when_processor_models_do_not_fit_in_ram() {
    let all_cpu = local_adapters::Placement::for_gpu(&gpu(false, None));
    let error = all_cpu.check_ram(Some(3_000)).unwrap_err().to_string();
    assert!(error.contains("Zamknij inne programy"), "{error}");
    assert_eq!(all_cpu.check_ram(Some(6_000)), Ok(()));
    assert_eq!(all_cpu.check_ram(None), Ok(()), "nieznany RAM");
    let all_gpu = local_adapters::Placement {
        stt_on_gpu: true,
        tts_on_gpu: true,
        mt_on_gpu: true,
        large_mt: true,
        light_mt: false,
        shared_memory: false,
        integrated: None,
    };
    assert_eq!(all_gpu.check_ram(Some(100)), Ok(()), "wszystko na karcie");
}

/// W teście na ślepo pełny tłumacz nie był lepszy, a jest wolniejszy i większy (ADR-0162).
#[test]
fn the_processor_translates_with_the_lighter_model() {
    let none = || local_adapters::Placement::for_gpu(&gpu(false, None));
    let mac = |free| local_adapters::Placement::for_gpu(&apple(Some(free)));
    for (free, all_cpu) in [
        (Some(3_584), none()),
        (Some(3_584), mac(3_584)),
        (Some(64_000), none()),
        (None, none()),
    ] {
        let light = all_cpu.with_light_mt(true, free);
        assert!(light.light_mt, "{free:?}");
        assert_eq!(light.check_ram(free), Ok(()), "{free:?}");
    }
    let error = none().with_light_mt(true, Some(2_048));
    let error = error.check_ram(Some(2_048)).unwrap_err().to_string();
    assert!(error.contains("potrzeba 3.3 GB"), "{error}");
    assert!(error.contains("tryb online"), "{error}");
    let on_card = local_adapters::Placement::for_gpu(&gpu(true, Some(16_000)));
    assert!(on_card.mt_on_gpu);
    assert_eq!(
        on_card.with_light_mt(true, Some(100)),
        on_card,
        "tłumaczy karta"
    );
}

/// Komputer bez karty pobiera tylko lżejszego tłumacza, więc grafika zintegrowana też go używa.
#[test]
fn integrated_graphics_translate_with_the_lighter_model() {
    let laptop = local_adapters::GpuStatus {
        integrated: Some(1),
        shared_memory: true,
        ..gpu(true, Some(16_000))
    };
    let plan = local_adapters::Placement::for_gpu(&laptop);
    assert_eq!(plan.integrated, Some(1));
    let light = plan.with_light_mt(true, Some(16_000));
    assert!(light.light_mt && light.mt_on_gpu);
    let full = plan.with_light_mt(false, Some(16_000));
    assert!(
        !full.light_mt && full.mt_on_gpu,
        "na dysku jest tylko pełny"
    );
}

/// Po aktualizacji bez sieci na dysku jest tylko pełny tłumacz: msza ma ruszyć, gdy się mieści.
#[test]
fn a_missing_lighter_translator_is_replaced_by_the_full_one_when_it_fits() {
    let none = local_adapters::Placement::for_gpu(&gpu(false, None));
    for free in [Some(4_400), Some(16_000), None] {
        assert!(!none.with_light_mt(false, free).light_mt, "{free:?}");
    }
    assert!(none.with_light_mt(false, Some(3_584)).light_mt);
}

#[test]
fn plan_names_the_stages_left_to_the_processor() {
    let none = local_adapters::Placement::for_gpu(&gpu(false, None));
    assert_eq!(
        none.cpu_stages(),
        ["rozpoznawanie mowy", "tłumaczenie", "głos"]
    );
}

#[test]
fn sidecar_process_drop_stops_child() {
    for use_drop in [false, true] {
        let (binary, args) = long_running_sidecar();
        let mut process = local_adapters::SidecarProcess::spawn(&binary, &args).unwrap();
        // Proces żyje kilka minut, więc PID bierzemy od razu, bez czekania na plik.
        let pid = process.id().expect("proces potomny ma PID");
        assert!(process.is_running(), "proces powinien działać");
        assert!(process_exists(pid), "proces potomny {pid} powinien działać");
        if use_drop {
            drop(process);
        } else {
            process.stop();
            assert!(!process.is_running(), "po stop proces nie działa");
            process.stop(); // idempotentne
            drop(process);
        }
        assert!(
            !process_exists(pid),
            "proces potomny {pid} powinien zostać zatrzymany"
        );
    }
}

/// Proces, który żyje ok. 5 min bez skryptu: `ping` na Windows, `sleep` gdzie indziej.
/// Na maszynie CI sam start PowerShella w `process_exists` potrafi trwać ponad 30 s.
fn long_running_sidecar() -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    {
        (
            PathBuf::from("ping"),
            vec!["-n".to_string(), "301".to_string(), "127.0.0.1".to_string()],
        )
    }
    #[cfg(not(windows))]
    {
        (PathBuf::from("sleep"), vec!["300".to_string()])
    }
}

fn process_exists(pid: u32) -> bool {
    #[cfg(unix)]
    {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
    #[cfg(windows)]
    {
        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!("exit [int]([bool](Get-Process -Id {pid} -ErrorAction SilentlyContinue))"),
            ])
            .status()
            .map(|status| !status.success())
            .unwrap_or(false)
    }
}

#[test]
fn fixed_mass_parts_never_reach_the_model() {
    // Serwer przyjmuje jedno połączenie: gdyby modlitwa poszła do modelu, kazanie dostałoby błąd.
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        // Zwykłe tłumaczenie, a nie dopisywanie do modlitwy bez kropki.
        assert!(head.starts_with("POST /v1/chat/completions"), "{head}");
        (
            200,
            "application/json",
            r#"{"choices":[{"message":{"content":"Bracia i siostry"}}]}"#
                .as_bytes()
                .to_vec(),
        )
    });
    let mut translator =
        local_adapters::LlamaServerTranslator::new(config(&url, Duration::from_secs(2)), "tiny");
    let prayer = "Notre Père qui es aux cieux, que ton nom soit sanctifié";
    assert_eq!(
        translator
            .translate_with_context(prayer, "fr", "pl", &[])
            .unwrap(),
        "Ojcze nasz, któryś jest w niebie, święć się imię Twoje,"
    );
    assert_eq!(
        translator
            .translate_with_context("chers frères et sœurs", "fr", "pl", &[prayer.to_string()])
            .unwrap(),
        "Bracia i siostry"
    );
    handle.join().unwrap();
}
