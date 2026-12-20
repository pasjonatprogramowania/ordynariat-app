//! Wyjście `ServerSink` na lokalnej atrapie serwera Icecasta (bez sieci zewnętrznej):
//! strumień bajtów, odrzucenie tokenu, zajęty punkt montowania, ponowne łączenie
//! po zerwaniu i brak wycieku tokenu w `Debug`/`Display`.

use broadcaster::server_sink::{
    MemorySecretStore, SecretError, SecretStore, SecretString, ServerSink, ServerSinkConfig,
    ServerState, map_sink_error,
};
use broadcaster::sink::{Sink, SinkError, StreamMode, base64};
use broadcaster::tunnel::Mp3Encoder;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

const TOKEN: &str = "sekret-tajny-token-xyz";

/// Atrapa enkodera: stałe bajty niezależne od PCM.
struct FixedEncoder(&'static [u8]);

impl Mp3Encoder for FixedEncoder {
    fn encode(&mut self, _pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        Ok(self.0.to_vec())
    }
}

/// Atrapa serwera: każde połączenie obsługuje `handler` w osobnym wątku.
/// Zwraca adres i licznik przyjętych połączeń.
fn fake_server(handler: impl Fn(TcpStream) + Send + Sync + 'static) -> (String, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
    let addr = listener.local_addr().unwrap().to_string();
    let accepted = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&accepted);
    let handler = Arc::new(handler);
    thread::spawn(move || {
        for stream in listener.incoming() {
            counter.fetch_add(1, Ordering::AcqRel);
            let Ok(stream) = stream else { break };
            let handler = Arc::clone(&handler);
            thread::spawn(move || handler(stream));
        }
    });
    (addr, accepted)
}

/// Czyta nagłówki żądania (do pustej linii).
fn read_headers(reader: &mut impl BufRead) -> Vec<String> {
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap() == 0 || line.trim().is_empty() {
            break;
        }
        headers.push(line.trim().to_owned());
    }
    headers
}

fn wait_accepted(accepted: &AtomicUsize, expected: usize) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while accepted.load(Ordering::Acquire) < expected {
        assert!(Instant::now() < deadline, "atrapa nie przyjęła połączenia");
        thread::sleep(Duration::from_millis(5));
    }
}

fn config(addr: &str, max_reconnects: usize) -> ServerSinkConfig {
    ServerSinkConfig {
        addr: addr.to_owned(),
        path: "/live/msza.mp3".into(),
        content_type: "audio/mpeg".into(),
        mode: StreamMode::Voice,
        timeout: Duration::from_secs(2),
        max_reconnects,
    }
}

#[test]
fn happy_path_streams_encoded_bytes_and_becomes_live() {
    const FRAME: &[u8] = b"mp3-frame-1";
    let (tx, rx) = mpsc::channel::<(Vec<String>, Vec<u8>)>();
    let (addr, _accepted) = fake_server(move |mut stream| {
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let headers = read_headers(&mut reader);
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
        stream.flush().unwrap();
        let mut body = vec![0u8; FRAME.len()];
        reader.read_exact(&mut body).unwrap();
        tx.send((headers, body)).unwrap();
    });
    let mut sink = ServerSink::new(
        config(&addr, 2),
        SecretString::new(TOKEN),
        FixedEncoder(FRAME),
    );
    sink.send(&[0.1, 0.2]).unwrap();
    assert_eq!(sink.state(), &ServerState::Live);
    assert_eq!(sink.reconnect_count(), 0);
    let (headers, body) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(headers[0], "PUT /live/msza.mp3 HTTP/1.1");
    let auth = format!(
        "Authorization: Basic {}",
        base64(format!("source:{TOKEN}").as_bytes())
    );
    assert!(headers.contains(&auth), "{headers:?}");
    assert!(headers.contains(&"Ice-Genre: voice".to_owned()));
    assert_eq!(body, FRAME);
}

#[test]
fn rejected_401_does_not_retry() {
    let (addr, accepted) = fake_server(|mut stream| {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        read_headers(&mut reader);
        stream
            .write_all(b"HTTP/1.1 401 Unauthorized\r\n\r\n")
            .unwrap();
    });
    let mut sink = ServerSink::new(
        config(&addr, 2),
        SecretString::new(TOKEN),
        FixedEncoder(b"x"),
    );
    assert_eq!(sink.send(&[0.1]), Err(SinkError::Rejected(401)));
    assert_eq!(sink.state(), &ServerState::Rejected);
    assert_eq!(sink.reconnect_count(), 0);
    wait_accepted(&accepted, 1);
    assert_eq!(accepted.load(Ordering::Acquire), 1);
}

#[test]
fn rejected_403_maps_to_mount_busy_without_retry() {
    let (addr, accepted) = fake_server(|mut stream| {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        read_headers(&mut reader);
        stream.write_all(b"HTTP/1.1 403 Forbidden\r\n\r\n").unwrap();
    });
    let mut sink = ServerSink::new(
        config(&addr, 2),
        SecretString::new(TOKEN),
        FixedEncoder(b"x"),
    );
    assert_eq!(sink.send(&[0.1]), Err(SinkError::Rejected(403)));
    assert_eq!(sink.state(), &ServerState::MountBusy);
    assert_eq!(sink.reconnect_count(), 0);
    wait_accepted(&accepted, 1);
    assert_eq!(accepted.load(Ordering::Acquire), 1);
}

#[test]
fn mid_stream_drop_reconnects_automatically() {
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let (closed_tx, closed_rx) = mpsc::channel::<()>();
    let seen = Arc::new(AtomicUsize::new(0));
    let index = Arc::clone(&seen);
    let (addr, _accepted) = fake_server(move |mut stream| {
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        read_headers(&mut reader);
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").unwrap();
        stream.flush().unwrap();
        if index.fetch_add(1, Ordering::AcqRel) == 0 {
            // Pierwsze połączenie zamykamy natychmiast po nagłówkach i sygnalizujemy klientowi.
            let _ = stream.shutdown(std::net::Shutdown::Both);
            drop(reader);
            drop(stream);
            let _ = closed_tx.send(());
            return;
        }
        let mut buf = [0u8; 64];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });
    let mut sink = ServerSink::new(
        config(&addr, 3),
        SecretString::new(TOKEN),
        FixedEncoder(b"reconnect-frame"),
    );
    // Pierwsza wysyłka nawiązuje połączenie i może trafić w bufor zamykanego gniazda.
    let _ = sink.send(&[0.1]);
    closed_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    let mut recovered = false;
    for _ in 0..10 {
        thread::sleep(Duration::from_millis(20));
        if sink.send(&[0.2]).is_ok() && sink.reconnect_count() >= 1 {
            recovered = true;
            break;
        }
    }
    assert!(recovered, "brak ponownego połączenia: {:?}", sink.state());
    assert_eq!(sink.state(), &ServerState::Live);
    assert!(sink.reconnect_count() >= 1);
    let received = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(!received.is_empty());
}

#[test]
fn raw_token_never_appears_in_debug_display_or_errors() {
    let secret = SecretString::new(TOKEN);
    let store = MemorySecretStore::default();
    store.set("icecast", &secret).unwrap();
    let config = config("127.0.0.1:1", 0);
    let sink = ServerSink::new(config.clone(), SecretString::new(TOKEN), FixedEncoder(b"x"));
    let rendered = [
        format!("{secret:?}"),
        format!("{secret}"),
        format!("{store:?}"),
        format!("{config:?}"),
        format!("{sink:?}"),
        format!("{:?}", ServerState::Reconnecting),
        format!("{:?}", ServerState::Error("błąd".into())),
        format!("{:?}", SinkError::Rejected(401)),
        format!("{}", SinkError::Rejected(401)),
        format!("{:?}", SinkError::Io("timeout".into())),
        format!("{:?}", map_sink_error(&SinkError::Io("timeout".into()))),
        format!("{:?}", map_sink_error(&SinkError::Rejected(500))),
        format!("{}", SecretError("brak".into())),
    ];
    for text in rendered {
        assert!(!text.contains(TOKEN), "token wyciekł w: {text}");
    }
    assert_eq!(format!("{secret:?}"), "[REDACTED]");
    assert_eq!(format!("{secret}"), "[REDACTED]");
    assert!(store.get("icecast").unwrap().is_some());
}
