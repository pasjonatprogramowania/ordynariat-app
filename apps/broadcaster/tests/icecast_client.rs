//! Klient źródła Icecasta na lokalnym serwerze testowym (bez zewnętrznych usług):
//! nagłówki `PUT`, token nadawcy jako hasło, odrzucenie drugiej transmisji.

use broadcaster::sink::{
    IcecastClient, IcecastTarget, STREAM_CONTENT_LENGTH, SinkError, StreamMode, base64,
};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

const TOKEN: &str = "source.test-token";

/// Nagłówki i treść odebrane przez atrapę.
type Received = (Vec<String>, Vec<u8>);

/// Atrapa Icecasta: pierwszy poprawny nadawca dostaje 200, każdy następny 403
/// (punkt montowania zajęty); zły token — 401. Każde połączenie w osobnym wątku,
/// jak w prawdziwym serwerze. Zwraca odebrane nagłówki i treść.
fn fake_icecast(connections: usize) -> (String, mpsc::Receiver<Received>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
    let addr = listener.local_addr().unwrap().to_string();
    let (tx, rx) = mpsc::channel();
    let busy = Arc::new(AtomicBool::new(false));
    thread::spawn(move || {
        for stream in listener.incoming().take(connections) {
            let (tx, busy) = (tx.clone(), Arc::clone(&busy));
            thread::spawn(move || handle(stream.unwrap(), &busy, &tx));
        }
    });
    (addr, rx)
}

fn handle(mut stream: TcpStream, busy: &AtomicBool, tx: &mpsc::Sender<Received>) {
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        if line.trim().is_empty() {
            break;
        }
        headers.push(line.trim().to_owned());
    }
    let expected = format!(
        "Authorization: Basic {}",
        base64(format!("source:{TOKEN}").as_bytes())
    );
    let status = if !headers.contains(&expected) {
        "401 Unauthorized"
    } else if busy.swap(true, Ordering::AcqRel) {
        "403 Mountpoint in use"
    } else {
        "200 OK"
    };
    write!(stream, "HTTP/1.1 {status}\r\nServer: fake\r\n\r\n").unwrap();
    stream.flush().unwrap();
    let mut body = Vec::new();
    if status.starts_with("200") {
        let _ = reader.read_to_end(&mut body);
    }
    let _ = tx.send((headers, body));
}

fn target(addr: &str, token: &str) -> IcecastTarget {
    IcecastTarget {
        addr: addr.to_owned(),
        path: "/live/msza.mp3".into(),
        token: token.to_owned(),
        content_type: "audio/mpeg".into(),
        mode: StreamMode::Voice,
    }
}

#[test]
fn source_put_sends_token_and_stream_bytes() {
    let (addr, rx) = fake_icecast(1);
    let mut client =
        IcecastClient::connect(&target(&addr, TOKEN), Duration::from_secs(2)).expect("połączenie");
    client.write_chunk(b"frame-1").unwrap();
    client.write_chunk(b"frame-2").unwrap();
    drop(client);
    let (headers, body) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(headers[0], "PUT /live/msza.mp3 HTTP/1.1");
    assert!(headers.contains(&"Content-Type: audio/mpeg".to_owned()));
    assert!(headers.contains(&"Ice-Public: 0".to_owned()));
    assert!(headers.contains(&"Ice-Genre: voice".to_owned()));
    assert!(
        headers
            .iter()
            .all(|header| !header.to_ascii_lowercase().starts_with("expect:")),
        "{headers:?}"
    );
    assert!(headers.contains(&format!("Content-Length: {STREAM_CONTENT_LENGTH}")));
    assert_eq!(body, b"frame-1frame-2");
}

#[test]
fn second_broadcast_is_rejected_by_server() {
    let (addr, _rx) = fake_icecast(2);
    let first =
        IcecastClient::connect(&target(&addr, TOKEN), Duration::from_secs(2)).expect("pierwszy");
    let second = IcecastClient::connect(&target(&addr, TOKEN), Duration::from_secs(2));
    assert_eq!(second.unwrap_err(), SinkError::Rejected(403));
    drop(first);
}

#[test]
fn wrong_token_is_rejected() {
    let (addr, _rx) = fake_icecast(1);
    let result = IcecastClient::connect(
        &target(&addr, "listener.not-a-source"),
        Duration::from_secs(2),
    );
    assert_eq!(result.unwrap_err(), SinkError::Rejected(401));
}

#[test]
fn unreachable_server_is_io_error() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    drop(listener);
    let result = IcecastClient::connect(&target(&addr, TOKEN), Duration::from_millis(500));
    assert!(matches!(result, Err(SinkError::Io(_))));
}
