//! Wbudowany serwer strumienia MP3 i fan-out dla trybu tunelu (ADR-0109 pkt 3).
//!
//! Serwer nasłuchuje tylko na `127.0.0.1`; adres publiczny wystawia `cloudflared`.
//! Token sesji jest częścią ścieżki (`/s/<token>/stream.mp3`) i nie trafia do logów.
//! Każdy słuchacz ma własny ograniczony kanał i wątek zapisujący, więc wolny klient
//! nie blokuje pozostałych: przy przepełnieniu bufora jest rozłączany (issue #668).

use crate::sink::{Sink, SinkError};
use std::io::{BufRead, BufReader, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Enkoder PCM → MP3 (sidecar; wybór enkodera to osobne issue — ADR-0109).
pub trait Mp3Encoder {
    /// Koduje porcję PCM mono do bajtów strumienia MP3.
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError>;
}

/// Ile porcji MP3 może czekać na jednego słuchacza, zanim zostanie rozłączony.
const CLIENT_BUFFER_CHUNKS: usize = 32;

const OK_HEADERS: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\n\
Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\
Icy-MetaData: 0\r\nTransfer-Encoding: chunked\r\n\r\n";
const HEAD_HEADERS: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\n\
Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\
Icy-MetaData: 0\r\n\r\n";
const NOT_FOUND: &[u8] = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\
Access-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
const BUSY: &[u8] = b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\
Retry-After: 5\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";

/// Jeden zarejestrowany słuchacz: kanał porcji i gniazdo do awaryjnego zamknięcia.
#[derive(Debug)]
struct ClientHandle {
    sender: SyncSender<Vec<u8>>,
    stream: TcpStream,
}

/// Wbudowany serwer HTTP strumienia MP3 (jeden token, limit słuchaczy).
#[derive(Debug)]
pub struct TunnelServer {
    addr: SocketAddr,
    path: String,
    clients: Arc<Mutex<Vec<ClientHandle>>>,
    shutdown: Arc<AtomicBool>,
    accept_thread: Option<thread::JoinHandle<()>>,
}

impl TunnelServer {
    /// Uruchamia serwer na wolnym porcie `127.0.0.1`; `max_listeners` ≥ 1.
    pub fn start(token: &str, max_listeners: usize) -> std::io::Result<Self> {
        assert!(!token.is_empty(), "token sesji nie może być pusty");
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let path = format!("/s/{token}/stream.mp3");
        let clients: Arc<Mutex<Vec<ClientHandle>>> = Arc::new(Mutex::new(Vec::new()));
        let shutdown = Arc::new(AtomicBool::new(false));
        let accept = {
            let clients = Arc::clone(&clients);
            let shutdown = Arc::clone(&shutdown);
            let path = path.clone();
            let max_listeners = max_listeners.max(1);
            thread::spawn(move || {
                while !shutdown.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let clients = Arc::clone(&clients);
                            let path = path.clone();
                            thread::spawn(move || {
                                handle_client(stream, &path, &clients, max_listeners);
                            });
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
            })
        };
        Ok(Self {
            addr,
            path,
            clients,
            shutdown,
            accept_thread: Some(accept),
        })
    }

    /// Adres nasłuchu (zawsze `127.0.0.1`).
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// Ścieżka strumienia z tokenem sesji.
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Liczba aktualnie podłączonych słuchaczy.
    pub fn listener_count(&self) -> usize {
        self.clients
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .len()
    }

    /// Wysyła bajty do wszystkich słuchaczy bez czekania na sieć.
    ///
    /// Klient z przepełnionym buforem jest rozłączany zamiast opóźniać resztę.
    pub fn broadcast(&self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        let mut clients = self
            .clients
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        clients.retain(|client| match client.sender.try_send(bytes.to_vec()) {
            Ok(()) => true,
            Err(TrySendError::Full(_)) => {
                let _ = client.stream.shutdown(Shutdown::Both);
                false
            }
            Err(TrySendError::Disconnected(_)) => false,
        });
    }
}

impl Drop for TunnelServer {
    fn drop(&mut self) {
        self.shutdown.store(true, Ordering::Release);
        if let Some(handle) = self.accept_thread.take() {
            let _ = handle.join();
        }
        let mut clients = self
            .clients
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        for client in clients.iter() {
            let _ = client.stream.shutdown(Shutdown::Both);
        }
        clients.clear();
    }
}

fn handle_client(
    mut stream: TcpStream,
    expected_path: &str,
    clients: &Mutex<Vec<ClientHandle>>,
    max_listeners: usize,
) {
    // Gniazdo przyjęte przez nasłuch nieblokujący dziedziczy ten tryb (Windows):
    // pierwszy odczyt wróciłby od razu i połączenie zostałoby zamknięte.
    if stream.set_nonblocking(false).is_err() {
        return;
    }
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let Some(request) = read_request_line(&mut stream) else {
        return;
    };
    let mut parts = request.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if target != expected_path || !matches!(method, "GET" | "HEAD") {
        let _ = stream.write_all(NOT_FOUND);
        return;
    }
    if method == "HEAD" {
        // Nagłówki jak dla strumienia, bez ciała i bez zajmowania miejsca słuchacza.
        let _ = stream.write_all(HEAD_HEADERS);
        return;
    }
    let mut list = clients.lock().unwrap_or_else(|error| error.into_inner());
    if list.len() >= max_listeners {
        let _ = stream.write_all(BUSY);
        return;
    }
    if stream
        .write_all(OK_HEADERS)
        .and_then(|()| stream.flush())
        .is_err()
    {
        return;
    }
    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let Ok(control) = stream.try_clone() else {
        return;
    };
    let (sender, receiver) = sync_channel(CLIENT_BUFFER_CHUNKS);
    spawn_writer(stream, receiver);
    list.push(ClientHandle {
        sender,
        stream: control,
    });
}

/// Wątek zapisujący porcje jednego słuchacza; kończy się po zamknięciu kanału.
fn spawn_writer(mut stream: TcpStream, payloads: Receiver<Vec<u8>>) {
    thread::spawn(move || {
        for payload in payloads {
            if write_chunk(&mut stream, &payload).is_err() {
                break;
            }
        }
        let _ = stream.write_all(b"0\r\n\r\n");
        let _ = stream.flush();
        let _ = stream.shutdown(Shutdown::Both);
    });
}

fn write_chunk(stream: &mut TcpStream, payload: &[u8]) -> std::io::Result<()> {
    write!(stream, "{:x}\r\n", payload.len())?;
    stream.write_all(payload)?;
    stream.write_all(b"\r\n")?;
    stream.flush()
}

fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    if reader.read_line(&mut line).ok()? == 0 {
        return None;
    }
    loop {
        let mut header = String::new();
        match reader.read_line(&mut header) {
            Ok(0) => break,
            Ok(_) if header.trim().is_empty() => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    Some(line.trim_end().to_string())
}

/// Wyjście potoku do wbudowanego serwera: koduje PCM i rozsyła do słuchaczy.
pub struct TunnelSink<E: Mp3Encoder> {
    server: TunnelServer,
    encoder: E,
}

impl<E: Mp3Encoder> TunnelSink<E> {
    /// Łączy serwer z enkoderem MP3.
    pub fn new(server: TunnelServer, encoder: E) -> Self {
        Self { server, encoder }
    }

    /// Dostęp do serwera (adres, ścieżka, liczba słuchaczy).
    pub fn server(&self) -> &TunnelServer {
        &self.server
    }
}

impl<E: Mp3Encoder> Sink for TunnelSink<E> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let mp3 = self.encoder.encode(pcm)?;
        self.server.broadcast(&mp3);
        Ok(())
    }
}
