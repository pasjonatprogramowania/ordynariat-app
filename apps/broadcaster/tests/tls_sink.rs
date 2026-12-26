//! TLS źródła Icecasta (ADR-0115) na lokalnym serwerze z certyfikatem self-signed:
//! brak `Expect: 100-continue`, ramowanie `Content-Length` (nie chunked), token
//! w nagłówku `Authorization` i odrzucenie 401 z czytelnym komunikatem.
//!
//! Certyfikat `fixtures/tls/cert.crt` i klucz PKCS#8 `fixtures/tls/key.pk8` są
//! self-signed (SAN: localhost, 127.0.0.1), ważne 100 lat od 2019-06-01 (macOS ogranicza
//! ważność certyfikatów wystawionych od lipca 2019); klient ufa im przez
//! wstrzyknięty magazyn zaufania, więc test nie łączy się z siecią.

use broadcaster::sink::{
    IcecastClient, IcecastTarget, STREAM_CONTENT_LENGTH, SinkError, StreamMode,
};
use native_tls::{Identity, TlsAcceptor};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

const CERT: &[u8] = include_bytes!("fixtures/tls/cert.crt");
const KEY: &[u8] = include_bytes!("fixtures/tls/key.pk8");
const TOKEN: &str = "source.test-token";

/// Nagłówki i treść odebrane przez atrapę.
type Received = (Vec<String>, Vec<u8>);

/// Czyta nagłówki żądania (do pustej linii); TLS nie ma `try_clone`, więc bajt po bajcie.
fn read_headers(stream: &mut impl Read) -> Vec<String> {
    let mut headers = Vec::new();
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if stream.read_exact(&mut byte).is_err() {
            break;
        }
        if byte[0] == b'\n' {
            let text = String::from_utf8_lossy(&line)
                .trim_end_matches('\r')
                .trim()
                .to_owned();
            line.clear();
            if text.is_empty() {
                break;
            }
            headers.push(text);
        } else {
            line.push(byte[0]);
        }
    }
    headers
}

/// Atrapa Icecasta po TLS: jedno połączenie, podany status odpowiedzi, zbieranie treści.
///
/// Windows Schannel potrzebuje do serwera TLS konta klucza prywatnego; w środowisku
/// testowym bez dostępu do magazynu kluczy (`os error 5`) test jest pomijany z
/// komunikatem. Na innych systemach (CI: Linux/OpenSSL) brak tożsamości to błąd testu.
fn tls_icecast(status: &'static str) -> Option<(String, mpsc::Receiver<Received>)> {
    tls_icecast_on("127.0.0.1", status)
}

/// Jak [`tls_icecast`], ale na wskazanym adresie pętli zwrotnej.
fn tls_icecast_on(ip: &str, status: &'static str) -> Option<(String, mpsc::Receiver<Received>)> {
    let identity = match Identity::from_pkcs8(CERT, KEY) {
        Ok(identity) => identity,
        Err(error) => {
            if !cfg!(windows) {
                panic!("tożsamość TLS: {error}");
            }
            eprintln!("POMINIĘTO test TLS: brak dostępu do magazynu kluczy: {error}");
            return None;
        }
    };
    let acceptor = TlsAcceptor::new(identity).expect("akceptor TLS");
    let listener = TcpListener::bind((ip, 0)).expect("port lokalny");
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let (stream, _) = listener.accept().expect("połączenie");
        // Klient odrzucający certyfikat przerywa handshake: wątek kończy się bez wyniku.
        let Ok(mut stream) = acceptor.accept(stream) else {
            return;
        };
        let headers = read_headers(&mut stream);
        write!(stream, "HTTP/1.1 {status}\r\n\r\n").unwrap();
        stream.flush().unwrap();
        let mut body = Vec::new();
        let mut buffer = [0u8; 1024];
        loop {
            match stream.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => body.extend_from_slice(&buffer[..n]),
            }
        }
        let _ = tx.send((headers, body));
    });
    Some((format!("https://{ip}:{port}"), rx))
}

fn target(addr: &str) -> IcecastTarget {
    IcecastTarget {
        addr: addr.to_owned(),
        path: "/live/msza.mp3".into(),
        token: TOKEN.to_owned(),
        content_type: "audio/mpeg".into(),
        mode: StreamMode::Voice,
    }
}

#[test]
fn tls_source_streams_without_expect_and_with_content_length() {
    let Some((addr, rx)) = tls_icecast("200 OK") else {
        return;
    };
    let mut client = IcecastClient::connect_with_root_certificate(
        &target(&addr),
        Duration::from_secs(5),
        Some(CERT),
    )
    .expect("połączenie TLS");
    client.write_chunk(b"frame-1").unwrap();
    client.write_chunk(b"frame-2").unwrap();
    drop(client);

    let (headers, body) = rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(headers[0], "PUT /live/msza.mp3 HTTP/1.1");
    assert_eq!(
        headers
            .iter()
            .filter(|header| header.starts_with("Host:"))
            .count(),
        1
    );
    assert!(
        headers
            .iter()
            .all(|header| !header.to_ascii_lowercase().starts_with("expect:")),
        "{headers:?}"
    );
    assert!(
        headers
            .iter()
            .all(|header| !header.to_ascii_lowercase().contains("transfer-encoding")),
        "{headers:?}"
    );
    assert!(headers.contains(&format!("Content-Length: {STREAM_CONTENT_LENGTH}")));
    assert!(
        headers
            .iter()
            .any(|header| header.starts_with("Authorization: Basic ")),
        "{headers:?}"
    );
    assert_eq!(body, b"frame-1frame-2");
}

#[test]
fn tls_401_is_rejected_with_token_message() {
    let Some((addr, _rx)) = tls_icecast("401 Unauthorized") else {
        return;
    };
    let error = IcecastClient::connect_with_root_certificate(
        &target(&addr),
        Duration::from_secs(5),
        Some(CERT),
    )
    .unwrap_err();
    assert_eq!(error, SinkError::Rejected(401));
    assert!(error.user_message().contains("token"), "{error}");
}

#[test]
fn untrusted_certificate_is_rejected_before_the_token_is_sent() {
    let Some((addr, rx)) = tls_icecast("200 OK") else {
        return;
    };
    let Err(error) = IcecastClient::connect(&target(&addr), Duration::from_secs(5)) else {
        panic!("certyfikat spoza magazynu zaufania");
    };
    assert!(error.to_string().contains("TLS"), "{error}");
    assert!(rx.recv_timeout(Duration::from_secs(10)).is_err());
}

/// Certyfikat jest dla `localhost`/`127.0.0.1`; `127.0.0.2` to inny host.
/// macOS nie ma domyślnie adresu `127.0.0.2`.
#[cfg(not(target_os = "macos"))]
#[test]
fn certificate_for_another_host_is_rejected() {
    let Some((addr, rx)) = tls_icecast_on("127.0.0.2", "200 OK") else {
        return;
    };
    let Err(error) = IcecastClient::connect_with_root_certificate(
        &target(&addr),
        Duration::from_secs(5),
        Some(CERT),
    ) else {
        panic!("certyfikat innego hosta");
    };
    assert!(error.to_string().contains("TLS"), "{error}");
    assert!(rx.recv_timeout(Duration::from_secs(10)).is_err());
}
