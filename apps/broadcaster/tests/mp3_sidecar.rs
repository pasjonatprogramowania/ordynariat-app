//! Testy integracyjne sidecar enkodera MP3 z serwerem tunelu i fan-outem.

use broadcaster::mp3_sidecar::{EncoderKind, Mp3SidecarConfig, SidecarMp3Encoder};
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

#[cfg(windows)]
const ENCODE_OK: &str = "echo FAKE-MP3-DATA";
#[cfg(unix)]
const ENCODE_OK: &str = "echo FAKE-MP3-DATA";

#[cfg(windows)]
const ENCODE_FAIL: &str = "echo boom 1>&2\r\nexit /b 2";
#[cfg(unix)]
const ENCODE_FAIL: &str = "echo boom >&2\nexit 2";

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

    let mut buf_first = vec![0u8; FAKE_MP3.len()];
    let mut buf_second = vec![0u8; FAKE_MP3.len()];
    first.read_exact(&mut buf_first).unwrap();
    second.read_exact(&mut buf_second).unwrap();
    assert_eq!(buf_first, FAKE_MP3);
    assert_eq!(buf_second, FAKE_MP3);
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
