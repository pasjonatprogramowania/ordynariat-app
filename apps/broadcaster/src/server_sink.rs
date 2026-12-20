//! Wyjście potoku do zewnętrznego serwera Icecasta z ponownym łączeniem
//! oraz bezpieczne przechowywanie tokenów (ADR-0105 pkt 2, ADR-0107).
//!
//! Token nadawcy nigdy nie trafia do `Debug`/`Display` ani do komunikatów błędów.

use crate::sink::{IcecastClient, IcecastTarget, Sink, SinkError, StreamMode};
use crate::tunnel::Mp3Encoder;
use std::collections::HashMap;
use std::fmt;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

/// Sekretny ciąg znaków (token, klucz), który nigdy nie jest drukowany jawnie.
///
/// Wewnętrzne bajty są zerowane przy zwolnieniu, więc sekret nie zostaje w pamięci
/// dłużej niż to konieczne. Trzymamy `Vec<u8>` (a nie `String`), żeby zerowanie było
/// w pełni bezpiecznym Rustem, bez `unsafe`.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretString(Vec<u8>);

impl SecretString {
    /// Tworzy sekret z wartości tekstowej.
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into().into_bytes())
    }

    /// Zwraca jawną wartość sekretu do użycia (np. w nagłówku autoryzacji).
    pub fn expose(&self) -> &str {
        std::str::from_utf8(&self.0).unwrap_or("")
    }

    /// Czy sekret jest pusty.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl Drop for SecretString {
    fn drop(&mut self) {
        self.0.fill(0);
        // Czarna skrzynka: kompilator nie może usunąć zerowania jako martwego zapisu.
        std::hint::black_box(&self.0);
    }
}

/// Błąd magazynu sekretów.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecretError(pub String);

impl fmt::Display for SecretError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "błąd magazynu sekretów: {}", self.0)
    }
}

impl std::error::Error for SecretError {}

/// Magazyn sekretów (tokeny nadawcy, klucze usług).
pub trait SecretStore: Send + Sync {
    /// Odczytuje sekret; `None` = brak klucza.
    fn get(&self, key: &str) -> Result<Option<SecretString>, SecretError>;
    /// Zapisuje (albo nadpisuje) sekret.
    fn set(&self, key: &str, value: &SecretString) -> Result<(), SecretError>;
    /// Usuwa sekret (brak klucza nie jest błędem).
    fn delete(&self, key: &str) -> Result<(), SecretError>;
}

/// Magazyn sekretów w pamięci (testy i tryb ulotny).
#[derive(Default)]
pub struct MemorySecretStore {
    entries: Mutex<HashMap<String, SecretString>>,
}

impl MemorySecretStore {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, SecretString>> {
        self.entries
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
}

impl fmt::Debug for MemorySecretStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("MemorySecretStore { .. }")
    }
}

impl SecretStore for MemorySecretStore {
    fn get(&self, key: &str) -> Result<Option<SecretString>, SecretError> {
        Ok(self.lock().get(key).cloned())
    }

    fn set(&self, key: &str, value: &SecretString) -> Result<(), SecretError> {
        self.lock().insert(key.to_owned(), value.clone());
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<(), SecretError> {
        self.lock().remove(key);
        Ok(())
    }
}

/// Stan wyjścia na serwer transmisji.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServerState {
    /// Rozłączony (brak aktywnego strumienia).
    Stopped,
    /// Trwa łączenie z serwerem.
    Connecting,
    /// Strumień jest nadawany.
    Live,
    /// Serwer odrzucił token (HTTP 401).
    Rejected,
    /// Punkt montowania jest zajęty (HTTP 403).
    MountBusy,
    /// Ponowne łączenie po zerwaniu.
    Reconnecting,
    /// Inny błąd serwera albo sieci.
    Error(String),
}

/// Tłumaczy błąd wyjścia na stan widoczny dla UI.
pub fn map_sink_error(err: &SinkError) -> ServerState {
    match err {
        SinkError::Rejected(401) => ServerState::Rejected,
        SinkError::Rejected(403) => ServerState::MountBusy,
        SinkError::Rejected(code) => {
            ServerState::Error(format!("serwer odrzucił transmisję (HTTP {code})"))
        }
        SinkError::Io(message) => ServerState::Error(message.clone()),
    }
}

/// Parametry wyjścia [`ServerSink`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerSinkConfig {
    /// `host:port` serwera Icecasta.
    pub addr: String,
    /// Ścieżka punktu montowania, np. `/live/msza.mp3`.
    pub path: String,
    /// Typ treści, np. `audio/mpeg`.
    pub content_type: String,
    /// Tryb transmisji ogłaszany w `Ice-Genre`.
    pub mode: StreamMode,
    /// Limit czasu pojedynczej operacji sieciowej.
    pub timeout: Duration,
    /// Ile razy ponowić połączenie po zerwaniu w jednej wysyłce.
    pub max_reconnects: usize,
}

/// Wyjście do serwera Icecasta: koduje PCM i wysyła strumień z ponownym łączeniem.
pub struct ServerSink<E: Mp3Encoder> {
    config: ServerSinkConfig,
    token: SecretString,
    encoder: E,
    client: Option<IcecastClient>,
    state: ServerState,
    reconnect_count: usize,
}

impl<E: Mp3Encoder> fmt::Debug for ServerSink<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServerSink")
            .field("config", &self.config)
            .field("token", &self.token)
            .field("state", &self.state)
            .field("reconnect_count", &self.reconnect_count)
            .finish()
    }
}

impl<E: Mp3Encoder> ServerSink<E> {
    /// Tworzy wyjście (bez połączenia; pierwsze `send` łączy się samo).
    pub fn new(config: ServerSinkConfig, token: SecretString, encoder: E) -> Self {
        Self {
            config,
            token,
            encoder,
            client: None,
            state: ServerState::Stopped,
            reconnect_count: 0,
        }
    }

    /// Bieżący stan wyjścia.
    pub fn state(&self) -> &ServerState {
        &self.state
    }

    /// Liczba ponownych połączeń od utworzenia wyjścia.
    pub fn reconnect_count(&self) -> usize {
        self.reconnect_count
    }

    /// Rozłącza strumień (kolejne `send` połączy się od nowa).
    pub fn disconnect(&mut self) {
        self.client = None;
        self.state = ServerState::Stopped;
    }

    /// Jedno próba połączenia; aktualizuje stan i zapisuje klienta przy sukcesie.
    fn connect_once(&mut self) -> Result<(), SinkError> {
        self.state = ServerState::Connecting;
        let target = IcecastTarget {
            addr: self.config.addr.clone(),
            path: self.config.path.clone(),
            token: self.token.expose().to_owned(),
            content_type: self.config.content_type.clone(),
            mode: self.config.mode,
        };
        match IcecastClient::connect(&target, self.config.timeout) {
            Ok(client) => {
                self.client = Some(client);
                self.state = ServerState::Live;
                Ok(())
            }
            Err(err) => {
                self.state = map_sink_error(&err);
                Err(err)
            }
        }
    }

    /// Zapisuje bajty do połączonego klienta; `None` = sukces, `Some` = błąd.
    fn write_encoded(&mut self, bytes: &[u8]) -> Option<SinkError> {
        match self.client.as_mut() {
            Some(client) => client.write_chunk(bytes).err(),
            None => Some(SinkError::Io("brak połączenia z serwerem".into())),
        }
    }
}

impl<E: Mp3Encoder> Sink for ServerSink<E> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let bytes = self.encoder.encode(pcm)?;
        if self.client.is_none() {
            // Odrzucenie (401/403) kończy się od razu — bez ponawiania.
            self.connect_once()?;
        }
        let Some(mut last_error) = self.write_encoded(&bytes) else {
            return Ok(());
        };
        if matches!(last_error, SinkError::Rejected(_)) {
            self.state = map_sink_error(&last_error);
            return Err(last_error);
        }
        self.client = None;
        for _ in 0..self.config.max_reconnects {
            self.state = ServerState::Reconnecting;
            self.reconnect_count += 1;
            match self.connect_once() {
                Err(error @ SinkError::Rejected(_)) => return Err(error),
                Err(error) => {
                    last_error = error;
                    continue;
                }
                Ok(()) => {}
            }
            match self.write_encoded(&bytes) {
                None => {
                    self.state = ServerState::Live;
                    return Ok(());
                }
                Some(error) => {
                    last_error = error;
                    if matches!(last_error, SinkError::Rejected(_)) {
                        self.state = map_sink_error(&last_error);
                        return Err(last_error);
                    }
                    self.client = None;
                }
            }
        }
        self.state = map_sink_error(&last_error);
        Err(last_error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_sink_error_covers_auth_mount_and_generic_codes() {
        assert_eq!(
            map_sink_error(&SinkError::Rejected(401)),
            ServerState::Rejected
        );
        assert_eq!(
            map_sink_error(&SinkError::Rejected(403)),
            ServerState::MountBusy
        );
        assert_eq!(
            map_sink_error(&SinkError::Rejected(500)),
            ServerState::Error("serwer odrzucił transmisję (HTTP 500)".into())
        );
        assert_eq!(
            map_sink_error(&SinkError::Io("timeout".into())),
            ServerState::Error("timeout".into())
        );
    }

    #[test]
    fn memory_secret_store_roundtrip_and_delete() {
        let store = MemorySecretStore::default();
        assert_eq!(store.get("token").unwrap(), None);
        let secret = SecretString::new("abc");
        store.set("token", &secret).unwrap();
        assert_eq!(store.get("token").unwrap(), Some(secret.clone()));
        store.delete("token").unwrap();
        assert_eq!(store.get("token").unwrap(), None);
        // Usunięcie nieistniejącego klucza nie jest błędem.
        store.delete("token").unwrap();
    }

    #[test]
    fn secret_string_redacts_debug_and_display() {
        let secret = SecretString::new("super-tajne");
        assert_eq!(secret.expose(), "super-tajne");
        assert!(!secret.is_empty());
        assert!(SecretString::new("").is_empty());
        assert_eq!(format!("{secret:?}"), "[REDACTED]");
        assert_eq!(format!("{secret}"), "[REDACTED]");
        assert_eq!(secret, SecretString::new("super-tajne"));
        assert_ne!(secret, SecretString::new("inne"));
    }
}
