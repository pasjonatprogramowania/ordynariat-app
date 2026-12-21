//! Pobieranie modeli przez https (ADR-0106, ADR-0116).

use broadcaster::models::{DownloadError, MODELS, Sources, Timeouts, download_model};
use std::net::{SocketAddr, TcpListener};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

/// Gniazdo, które przyjmuje połączenie i od razu je zamyka (nieudany handshake TLS).
fn closing_listener() -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        for stream in listener.incoming().take(4) {
            drop(stream);
        }
    });
    addr
}

/// Regresja: agent ureq bez jawnego dostawcy TLS panikował na każdym `https://`
/// (Hugging Face, lustro, wydania GitHub), więc tryb lokalny nie mógł pobrać modeli.
#[test]
fn https_download_fails_cleanly_instead_of_panicking() {
    let addr = closing_listener();
    let sources = Sources {
        mirror: None,
        hf: format!("https://{addr}"),
        timeouts: Timeouts {
            connect: Duration::from_secs(2),
            response: Duration::from_secs(2),
            read: Duration::from_secs(2),
        },
    };
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("model_download_tls");
    let cancel = AtomicBool::new(false);
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        download_model(&MODELS[0], &dir, &sources, &cancel, &mut |_| {})
    }));
    let result = result.expect("pobieranie przez https nie może panikować");
    assert!(
        matches!(result, Err(DownloadError::Unreachable(_))),
        "oczekiwany błąd źródła, jest {result:?}"
    );
}
