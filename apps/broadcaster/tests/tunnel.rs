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
    let expected = b"mp3:2;";
    let mut buf_first = [0u8; 6];
    let mut buf_second = [0u8; 6];
    first.read_exact(&mut buf_first).unwrap();
    second.read_exact(&mut buf_second).unwrap();
    assert_eq!(&buf_first, expected);
    assert_eq!(&buf_second, expected);
    assert_eq!(sink.server().listener_count(), 2);
}

#[test]
fn headers_are_streaming_and_not_cached() {
    let server = TunnelServer::start("tok-headers", 2).unwrap();
    let path = server.path().to_string();
    let mut client = request(server.addr(), &path);
    let headers = read_headers(&mut client);
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert!(headers.contains("Content-Type: audio/mpeg"));
    assert!(headers.contains("Cache-Control: no-store"));
    assert!(headers.contains("Icy-MetaData: 0"));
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
    let mut buf = [0u8; 1];
    assert!(matches!(client.read(&mut buf), Ok(0) | Err(_)));
    assert!(TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_err());
}
