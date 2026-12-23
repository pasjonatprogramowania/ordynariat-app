//! Testy integracyjne sidecar enkodera MP3 z serwerem tunelu i fan-outem (issue #668).
//!
//! Prawdziwego `ffmpeg` nie ma w CI: enkoder to skrypt atrapa, tak jak dotychczas.

use broadcaster::mp3_sidecar::{
    EncoderKind, Mp3SidecarConfig, SidecarMp3Encoder, generate_session_token,
};
use broadcaster::sink::{Sink, SinkError};
use broadcaster::tunnel::{Mp3Encoder, TunnelServer, TunnelSink};
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

/// Na Linuxie równoległy zapis skryptu i spawn innego testu daje ETXTBSY.
static SCRIPT_LOCK: Mutex<()> = Mutex::new(());

fn temp_script(name: &str, body: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("mp3-sidecar-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    #[cfg(windows)]
    {
        let path = dir.join("fake.cmd");
        fs::write(&path, format!("@echo off\r\n{body}\r\n")).unwrap();
        path
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("fake.sh");
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        path
    }
}

/// Czyta stdin do końca jak ffmpeg: proces zakończony przed zapisem PCM dałby „Broken pipe”.
#[cfg(windows)]
const ENCODE_OK: &str = "echo FAKE-MP3-DATA\r\nmore >nul";
#[cfg(unix)]
const ENCODE_OK: &str = "echo FAKE-MP3-DATA\ncat >/dev/null";

#[cfg(windows)]
const ENCODE_FAIL: &str = "echo boom 1>&2\r\nexit /b 2";
#[cfg(unix)]
const ENCODE_FAIL: &str = "echo boom >&2\nexit 2";

/// Długowieczny proces: jeden znacznik startu, potem czeka (nie czyta stdin).
#[cfg(windows)]
const ENCODE_LOOP: &str = "echo STARTED\r\n:loop\r\nping -n 2 127.0.0.1 >nul\r\ngoto loop";
#[cfg(unix)]
const ENCODE_LOOP: &str = "echo STARTED\nwhile true; do sleep 0.2; done";

#[cfg(windows)]
const FAKE_MP3: &[u8] = b"FAKE-MP3-DATA\r\n";
#[cfg(unix)]
const FAKE_MP3: &[u8] = b"FAKE-MP3-DATA\n";

fn request(addr: SocketAddr, path: &str) -> TcpStream {
    let mut stream = TcpStream::connect(addr).expect("połączenie");
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
    stream.flush().unwrap();
    stream
}

fn read_headers(stream: &mut TcpStream) -> String {
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while !buf.ends_with(b"\r\n\r\n") {
        let n = stream.read(&mut byte).expect("nagłówki");
        assert!(n > 0, "połączenie zamknięte przed nagłówkami");
        buf.push(byte[0]);
    }
    String::from_utf8(buf).expect("UTF-8")
}

/// Czyta jedną porcję `Transfer-Encoding: chunked`.
fn read_chunk(stream: &mut TcpStream) -> Vec<u8> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        let n = stream.read(&mut byte).expect("rozmiar porcji");
        assert!(n > 0, "połączenie zamknięte przed porcją");
        if byte[0] == b'\n' {
            assert!(line.ends_with(b"\r"), "porcja bez CRLF");
            line.pop();
            break;
        }
        line.push(byte[0]);
    }
    let text = String::from_utf8(line).expect("hex UTF-8");
    let size = usize::from_str_radix(text.trim(), 16).expect("rozmiar hex");
    let mut data = vec![0u8; size];
    stream.read_exact(&mut data).expect("dane porcji");
    let mut crlf = [0u8; 2];
    stream.read_exact(&mut crlf).expect("koniec porcji");
    assert_eq!(&crlf, b"\r\n");
    data
}

fn wait_listeners(server: &TunnelServer, expected: usize) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while server.listener_count() < expected {
        assert!(
            Instant::now() < deadline,
            "klient nie został zarejestrowany w czasie"
        );
        thread::sleep(Duration::from_millis(5));
    }
}

fn count(haystack: &[u8], needle: &[u8]) -> usize {
    haystack
        .windows(needle.len())
        .filter(|window| *window == needle)
        .count()
}

#[test]
fn sidecar_encoder_with_tunnel_sink_fans_out_to_two_clients() {
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let script = temp_script("fanout", ENCODE_OK);
    let server = TunnelServer::start("tok-sidecar", 2).unwrap();
    let addr = server.addr();
    let path = server.path().to_string();

    let mut first = request(addr, &path);
    let mut second = request(addr, &path);
    assert!(read_headers(&mut first).starts_with("HTTP/1.1 200"));
    assert!(read_headers(&mut second).starts_with("HTTP/1.1 200"));
    wait_listeners(&server, 2);

    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut sink = TunnelSink::new(server, SidecarMp3Encoder::new(config));
    sink.send(&[0.0, 0.5]).unwrap();

    assert_eq!(read_chunk(&mut first), FAKE_MP3);
    assert_eq!(read_chunk(&mut second), FAKE_MP3);
    assert_eq!(sink.server().listener_count(), 2);

    let mut wrong = request(addr, "/s/zly-token/stream.mp3");
    assert!(read_headers(&mut wrong).starts_with("HTTP/1.1 404"));

    let mut third = request(addr, &path);
    assert!(read_headers(&mut third).starts_with("HTTP/1.1 503"));
}

#[test]
fn missing_binary_returns_sink_io_error() {
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let config = Mp3SidecarConfig::new(
        PathBuf::from("missing-mp3-sidecar-for-test"),
        EncoderKind::Ffmpeg,
    );
    let mut encoder = SidecarMp3Encoder::new(config);
    let error = encoder.encode(&[0.0]).unwrap_err();
    assert!(matches!(error, SinkError::Io(_)), "{error:?}");
}

#[test]
fn nonzero_exit_returns_sink_io_error() {
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let script = temp_script("fail", ENCODE_FAIL);
    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut encoder = SidecarMp3Encoder::new(config);
    match encoder.encode(&[0.0]) {
        Err(SinkError::Io(message)) => assert!(message.contains("boom"), "{message}"),
        other => panic!("oczekiwano SinkError::Io, otrzymano {other:?}"),
    }
}

#[test]
fn many_sends_share_one_encoder_process() {
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let script = temp_script("loop", ENCODE_LOOP);
    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut encoder = SidecarMp3Encoder::new(config);

    let mut output = encoder.encode(&[0.1; 320]).unwrap();
    assert!(count(&output, b"STARTED") >= 1, "pierwsza porcja z procesu");
    // Drugi send trafia do tego samego procesu: brak nowego znacznika startu.
    output.extend(encoder.encode(&[0.1; 320]).unwrap());
    assert_eq!(count(&output, b"STARTED"), 1, "jeden proces na sesję");
}

#[test]
fn steady_state_encode_does_not_wait_for_encoder_output() {
    // Enkoder buforuje (ffmpeg oddaje MP3 porcjami): po rozgrzaniu sesji `encode`
    // nie może czekać na wyjście, bo pacer wysyła porcje co ~100 ms w czasie rzeczywistym.
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let script = temp_script("steady", ENCODE_LOOP);
    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut encoder = SidecarMp3Encoder::new(config);
    let first = encoder.encode(&[0.1; 1600]).unwrap();
    assert!(
        count(&first, b"STARTED") >= 1,
        "sesja rozgrzana pierwszą porcją"
    );

    let started = Instant::now();
    for _ in 0..5 {
        encoder.encode(&[0.1; 1600]).unwrap();
    }
    assert!(
        started.elapsed() < Duration::from_millis(500),
        "5 porcji trwało {:?} — encode czeka na wyjście enkodera",
        started.elapsed()
    );
}

#[test]
fn stop_and_drop_end_the_process_within_the_timeout() {
    let _lock = SCRIPT_LOCK.lock().unwrap();
    let script = temp_script("stop", ENCODE_LOOP);
    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut encoder = SidecarMp3Encoder::new(config);
    let _ = encoder.encode(&[0.0; 320]).unwrap();

    let started = Instant::now();
    encoder.stop();
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "stop trwał {:?}",
        started.elapsed()
    );
    encoder.stop(); // drugi stop nic nie robi

    let script = temp_script("drop", ENCODE_LOOP);
    let config = Mp3SidecarConfig::new(script, EncoderKind::Ffmpeg);
    let mut encoder = SidecarMp3Encoder::new(config);
    let _ = encoder.encode(&[0.0; 320]).unwrap();
    let started = Instant::now();
    drop(encoder);
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn session_token_is_128_bits_and_varies() {
    let first = generate_session_token();
    let second = generate_session_token();
    assert_eq!(first.len(), 32, "{first}");
    assert!(first.chars().all(|c| c.is_ascii_hexdigit()), "{first}");
    assert_ne!(first, second);
}
