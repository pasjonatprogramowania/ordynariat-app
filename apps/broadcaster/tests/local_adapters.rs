//! Testy lokalnych adapterów silników (#612): atrapa HTTP na TcpListener, bez sieci.

use broadcaster::local_adapters;
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use broadcaster::wav;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread::{self, JoinHandle};
use std::time::Duration;

/// Jeden test naraz dotyka plików wykonywalnych sidecara (ETXTBSY na Linuksie).
static SIDECAR_LOCK: Mutex<()> = Mutex::new(());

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

fn config(base_url: &str, timeout: Duration) -> local_adapters::LocalEndpointConfig {
    local_adapters::LocalEndpointConfig {
        base_url: base_url.to_string(),
        timeout,
    }
}

#[test]
fn crisp_asr_transcribes_wav_and_handles_empty_speech() {
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        assert!(head.starts_with("POST /transcribe?lang=pl"), "{head}");
        let audio = wav::parse_pcm16_mono(request_body(request)).unwrap();
        assert_eq!(audio.sample_rate, 16_000);
        assert_eq!(audio.samples.len(), 160);
        (200, "application/json", br#"{"text":"witaj"}"#.to_vec())
    });
    let mut stt = local_adapters::CrispAsrStt::new(config(&url, Duration::from_secs(2)));
    assert_eq!(stt.transcribe(&[0.5; 160], "pl"), Ok("witaj".to_string()));
    handle.join().unwrap();

    let (url, handle) = serve_once(|_| (200, "application/json", br#"{"text":""}"#.to_vec()));
    let mut stt = local_adapters::CrispAsrStt::new(config(&url, Duration::from_secs(2)));
    assert_eq!(stt.transcribe(&[], "pl"), Ok(String::new()));
    handle.join().unwrap();
}

#[test]
fn llama_server_translates_via_chat_completions() {
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        assert!(head.starts_with("POST /v1/chat/completions"), "{head}");
        let body = String::from_utf8_lossy(request_body(request));
        assert!(body.contains("\"model\":\"tiny\""), "{body}");
        assert!(body.contains("\"role\":\"system\""), "{body}");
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
fn tts_server_decodes_returned_wav() {
    let (url, handle) = serve_once(|request| {
        let head = String::from_utf8_lossy(request);
        assert!(head.starts_with("POST /synthesize"), "{head}");
        let body = String::from_utf8_lossy(request_body(request));
        assert!(body.contains("\"text\":\"Cześć\""), "{body}");
        assert!(body.contains("\"lang\":\"pl\""), "{body}");
        let audio = wav::encode_pcm16_mono(&wav::Mono {
            sample_rate: 22_050,
            samples: vec![0.25, -0.25, 0.5],
        });
        (200, "audio/wav", audio)
    });
    let mut tts = local_adapters::TtsServerSynthesizer::new(config(&url, Duration::from_secs(2)));
    let samples = tts.synthesize("Cześć", "pl").unwrap();
    assert_eq!(samples.len(), 3);
    assert!((samples[0] - 0.25).abs() < 1e-3);
    assert!((samples[1] + 0.25).abs() < 1e-3);
    assert!((samples[2] - 0.5).abs() < 1e-3);
    handle.join().unwrap();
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
    let mut stt = local_adapters::CrispAsrStt::new(config(&url, Duration::from_millis(150)));
    assert_eq!(stt.transcribe(&[0.1; 16], "pl"), Err(EngineError::Timeout));
    handle.join().unwrap();
}

#[test]
fn http_503_and_unreachable_map_to_unavailable() {
    let (url, handle) = serve_once(|_| (503, "text/plain", "przeciążony".as_bytes().to_vec()));
    let mut stt = local_adapters::CrispAsrStt::new(config(&url, Duration::from_secs(2)));
    assert!(matches!(
        stt.transcribe(&[0.0; 4], "pl"),
        Err(EngineError::Unavailable(_))
    ));
    handle.join().unwrap();

    // Port zwolniony po zamknięciu gniazda: połączenie zostanie odrzucone.
    // Windows zgłasza odmowę po ~2 s, więc limit czasu musi być dłuższy niż w teście timeoutu.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);
    let mut stt = local_adapters::CrispAsrStt::new(config(
        &format!("http://{address}"),
        Duration::from_secs(5),
    ));
    let result = stt.transcribe(&[0.0; 4], "pl");
    assert!(
        matches!(result, Err(EngineError::Unavailable(_))),
        "{result:?}"
    );
}

#[test]
fn require_gpu_rejects_missing_gpu_with_reason() {
    let missing = local_adapters::GpuStatus {
        available: false,
        name: None,
        reason: "brak sterownika CUDA".to_string(),
    };
    assert_eq!(
        local_adapters::require_gpu(&missing),
        Err(EngineError::Unavailable(
            "brak GPU: brak sterownika CUDA".to_string()
        ))
    );
    let present = local_adapters::GpuStatus {
        available: true,
        name: Some("RTX 4060".to_string()),
        reason: "wykryto kartę".to_string(),
    };
    assert_eq!(local_adapters::require_gpu(&present), Ok(()));
}

#[test]
fn sidecar_process_drop_stops_child() {
    let _guard = SIDECAR_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let dir = temp_dir("sidecar");
    for use_drop in [false, true] {
        let pid_file = dir.join(format!("pid-{use_drop}"));
        let (binary, args) = fake_sidecar(&dir, &pid_file);
        let mut process = local_adapters::SidecarProcess::spawn(&binary, &args).unwrap();
        let pid = wait_for_pid(&pid_file);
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
    let _ = std::fs::remove_dir_all(&dir);
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("broadcaster-612-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Skrypt sidecara: zapisuje PID, potem długo śpi (proces w miejscu, bez dzieci).
fn fake_sidecar(dir: &Path, pid_file: &Path) -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    {
        let script = dir.join("fake_sidecar.ps1");
        std::fs::write(
            &script,
            "$PID | Out-File -FilePath $args[0] -Encoding ascii\r\nStart-Sleep -Seconds 30\r\n",
        )
        .unwrap();
        (
            PathBuf::from("powershell"),
            vec![
                "-NoProfile".to_string(),
                "-NonInteractive".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-File".to_string(),
                script.display().to_string(),
                pid_file.display().to_string(),
            ],
        )
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        let script = dir.join("fake_sidecar.sh");
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\necho $$ > '{}'\nexec sleep 30\n",
                pid_file.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        (script, Vec::new())
    }
}

fn wait_for_pid(pid_file: &Path) -> u32 {
    for _ in 0..250 {
        if let Ok(text) = std::fs::read_to_string(pid_file)
            && let Ok(pid) = text.trim().parse()
        {
            return pid;
        }
        thread::sleep(Duration::from_millis(20));
    }
    panic!("brak pliku pid {}", pid_file.display());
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
