use broadcaster::sink::{Sink, SinkError};
use broadcaster::tunnel::{Mp3Encoder, TunnelServer, TunnelSink};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::thread;
use std::time::{Duration, Instant};

struct FakeEncoder;

impl Mp3Encoder for FakeEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        Ok(format!("mp3:{};", pcm.len()).into_bytes())
    }
}

fn request(addr: SocketAddr, path: &str) -> TcpStream {
    request_with(addr, "GET", path)
}

fn request_with(addr: SocketAddr, method: &str, path: &str) -> TcpStream {
    let mut stream = TcpStream::connect(addr).expect("połączenie");
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: localhost\r\n\r\n"
    )
    .unwrap();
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

/// Czyta jedną porcję `Transfer-Encoding: chunked` (rozmiar hex + dane + CRLF).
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

#[test]
fn two_clients_receive_the_same_bytes() {
    let server = TunnelServer::start("tok-abc", 4).unwrap();
    assert_eq!(server.path(), "/s/tok-abc/stream.mp3");
    assert!(server.addr().ip().is_loopback());
    let path = server.path().to_string();
    let mut first = request(server.addr(), &path);
    let mut second = request(server.addr(), &path);
    assert!(read_headers(&mut first).starts_with("HTTP/1.1 200"));
    assert!(read_headers(&mut second).starts_with("HTTP/1.1 200"));
    wait_listeners(&server, 2);

    let mut sink = TunnelSink::new(server, FakeEncoder);
    sink.send(&[0.1, 0.2]).unwrap();
    assert_eq!(read_chunk(&mut first), b"mp3:2;");
    assert_eq!(read_chunk(&mut second), b"mp3:2;");
    assert_eq!(sink.server().listener_count(), 2);
}

/// Późny słuchacz zaczyna od pełnych ramek ciszy i ostatnich 5 s dźwięku (ADR-0135).
#[test]
fn late_listener_starts_with_silent_frames_and_recent_audio() {
    const INTRO: &[u8] = include_bytes!("../../../infra/icecast/msza-intro.mp3");
    let server = TunnelServer::start("tok-late", 2).unwrap();
    let audio: Vec<u8> = (0..60_000u32).map(|i| (i % 251) as u8).collect();
    for part in audio.chunks(700) {
        server.broadcast(part);
    }
    let path = server.path().to_string();
    let mut late = request(server.addr(), &path);
    assert!(read_headers(&mut late).starts_with("HTTP/1.1 200"));
    let start = read_chunk(&mut late);
    assert_eq!(&start[..INTRO.len()], INTRO);
    assert!(start[INTRO.len()..] == audio[20_000..], "ostatnie 40 000 B");

    // Dalej idzie tylko nowy dźwięk: nic się nie powtarza i nic nie ginie.
    wait_listeners(&server, 1);
    server.broadcast(b"nowe");
    assert_eq!(read_chunk(&mut late), b"nowe");
}

#[test]
fn headers_are_streaming_chunked_and_not_cached() {
    let server = TunnelServer::start("tok-headers", 2).unwrap();
    let path = server.path().to_string();
    let mut client = request(server.addr(), &path);
    let headers = read_headers(&mut client);
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert!(headers.contains("Content-Type: audio/mpeg"));
    assert!(headers.contains("Cache-Control: no-store"));
    assert!(headers.contains("Icy-MetaData: 0"));
    assert!(headers.contains("Transfer-Encoding: chunked"));
    assert!(headers.contains("Access-Control-Allow-Origin: *"));
}

#[test]
fn head_returns_headers_without_body_or_listener_slot() {
    let server = TunnelServer::start("tok-head", 2).unwrap();
    let path = server.path().to_string();
    let mut client = request_with(server.addr(), "HEAD", &path);
    let headers = read_headers(&mut client);
    assert!(headers.starts_with("HTTP/1.1 200"), "{headers}");
    assert!(headers.contains("Content-Type: audio/mpeg"), "{headers}");
    assert!(
        headers.contains("Access-Control-Allow-Origin: *"),
        "{headers}"
    );
    assert_eq!(server.listener_count(), 0, "HEAD nie zajmuje miejsca");

    let mut buf = [0u8; 1];
    assert!(matches!(client.read(&mut buf), Ok(0) | Err(_)), "bez ciała");
}

#[test]
fn wrong_token_or_path_is_rejected() {
    let server = TunnelServer::start("tok-right", 2).unwrap();
    for path in ["/s/tok-wrong/stream.mp3", "/s/tok-right/inny", "/"] {
        let mut client = request(server.addr(), path);
        let headers = read_headers(&mut client);
        assert!(headers.starts_with("HTTP/1.1 404"), "{path}: {headers}");
    }
    assert_eq!(server.listener_count(), 0);
}

#[test]
fn listener_limit_is_enforced() {
    let server = TunnelServer::start("tok-limit", 1).unwrap();
    let path = server.path().to_string();
    let mut first = request(server.addr(), &path);
    assert!(read_headers(&mut first).starts_with("HTTP/1.1 200"));
    wait_listeners(&server, 1);
    let mut second = request(server.addr(), &path);
    let headers = read_headers(&mut second);
    assert!(headers.starts_with("HTTP/1.1 503"), "{headers}");
    assert_eq!(server.listener_count(), 1);
}

#[test]
fn stop_closes_listener_and_clients() {
    let server = TunnelServer::start("tok-stop", 2).unwrap();
    let addr = server.addr();
    let path = server.path().to_string();
    let mut client = request(addr, &path);
    assert!(read_headers(&mut client).starts_with("HTTP/1.1 200"));
    wait_listeners(&server, 1);
    drop(server);
    let mut buf = [0u8; 1024];
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match client.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) if Instant::now() < deadline => continue,
            Ok(_) => panic!("klient nie został zamknięty"),
        }
    }
    assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err());
}

#[test]
fn slow_client_does_not_delay_fast_client_and_is_dropped() {
    let server = TunnelServer::start("tok-slow", 4).unwrap();
    let path = server.path().to_string();
    let mut fast = request(server.addr(), &path);
    // Wolny klient czyta tylko nagłówki i potem nic nie odbiera.
    let mut slow = request(server.addr(), &path);
    assert!(read_headers(&mut fast).starts_with("HTTP/1.1 200"));
    assert!(read_headers(&mut slow).starts_with("HTTP/1.1 200"));
    wait_listeners(&server, 2);

    // Bufory gniazd bywają duże (na Linuksie po kilka MB), więc test wysyła porcje
    // aż do rozłączenia wolnego klienta, z limitem 64 MB. Szybki klient potwierdza
    // każdą porcję, zanim pójdzie następna - inaczej sam mógłby zostać w tyle.
    const CHUNK: usize = 64 * 1024;
    const MAX_SENDS: usize = 1024;
    let (received, confirmations) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut pending = 0;
        loop {
            let len = read_chunk(&mut fast).len();
            if len == 0 {
                return;
            }
            pending += len;
            while pending >= CHUNK {
                pending -= CHUNK;
                if received.send(()).is_err() {
                    return;
                }
            }
        }
    });

    let chunk = vec![7u8; CHUNK];
    let mut sends = 0;
    while server.listener_count() > 1 {
        assert!(
            sends < MAX_SENDS,
            "wolny klient nie został rozłączony po przepełnieniu bufora"
        );
        let started = Instant::now();
        server.broadcast(&chunk);
        assert!(
            started.elapsed() < Duration::from_millis(100),
            "broadcast czekał na wolnego klienta: {:?}",
            started.elapsed()
        );
        confirmations
            .recv_timeout(Duration::from_secs(2))
            .expect("szybki klient nie dostał porcji");
        sends += 1;
    }
    assert_eq!(server.listener_count(), 1, "został tylko szybki klient");
}

#[test]
fn client_sending_request_after_accept_is_served() {
    let server = TunnelServer::start("tok-late", 2).unwrap();
    let path = server.path().to_string();
    let mut client = TcpStream::connect(server.addr()).expect("połączenie");
    client
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    // Nic nie wysyłamy, dopóki serwer nie przyjmie połączenia: na Windows gniazdo
    // dziedziczy tryb nieblokujący po nasłuchu i pierwszy odczyt kończy się od razu,
    // więc klient widzi zamknięcie strumienia zamiast czekania na żądanie.
    let mut probe = [0u8; 1];
    match client.read(&mut probe) {
        Ok(0) => panic!("serwer zamknął połączenie przed żądaniem"),
        Ok(_) => panic!("serwer wysłał dane bez żądania"),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            ) => {}
        Err(error) => panic!("odczyt: {error}"),
    }
    // Serwer czeka na żądanie: wysyłamy je w dwóch częściach.
    client
        .write_all(format!("GET {path} HTTP/1.1\r\nHost: localhost\r\n").as_bytes())
        .unwrap();
    client.flush().unwrap();
    client.write_all(b"\r\n").unwrap();
    client.flush().unwrap();
    let headers = read_headers(&mut client);
    assert!(headers.starts_with("HTTP/1.1 200"), "{headers}");
}
