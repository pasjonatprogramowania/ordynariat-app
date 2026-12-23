//! Wyjście potoku do zewnętrznego serwera Icecasta z ponownym łączeniem
//! oraz bezpieczne przechowywanie tokenów (ADR-0105 pkt 2, ADR-0107).
//!
//! Token nadawcy nigdy nie trafia do `Debug`/`Display` ani do komunikatów błędów.

use crate::clock::{Clock, SystemClock};
use crate::sink::{IcecastClient, IcecastTarget, Sink, SinkError, StreamMode};
use crate::tunnel::Mp3Encoder;
use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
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

/// Domyślna nazwa usługi systemowego magazynu sekretów.
pub const DEFAULT_KEYRING_SERVICE: &str = "pl.ordynariat.broadcaster";

/// Magazyn sekretów w systemowym pęku kluczy (Windows Credential Manager,
/// macOS Keychain, Secret Service na Linuksie).
///
/// Wartości sekretów nigdy nie trafiają do błędów ani do `Debug`.
#[derive(Clone, PartialEq, Eq)]
pub struct OsSecretStore {
    service: String,
}

impl OsSecretStore {
    /// Tworzy magazyn dla nazwy usługi (przedrostek wpisów w pęku kluczy).
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }
}

impl Default for OsSecretStore {
    fn default() -> Self {
        Self::new(DEFAULT_KEYRING_SERVICE)
    }
}

impl fmt::Debug for OsSecretStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OsSecretStore")
            .field("service", &self.service)
            .finish_non_exhaustive()
    }
}

/// Mapuje błąd pęku kluczy na [`SecretError`] bez treści sekretu.
///
/// `NoEntry` przy odczycie/usunięciu nie jest błędem — obsługują go `get`/`delete`.
fn map_keyring_error(error: keyring::Error, action: &str) -> SecretError {
    if matches!(error, keyring::Error::NoEntry) {
        return SecretError(format!("brak wpisu w magazynie systemowym ({action})"));
    }
    SecretError(format!(
        "nie udało się {action} sekretu w magazynie systemowym"
    ))
}

impl SecretStore for OsSecretStore {
    fn get(&self, key: &str) -> Result<Option<SecretString>, SecretError> {
        let entry = keyring::Entry::new(&self.service, key)
            .map_err(|error| map_keyring_error(error, "odczytać"))?;
        match entry.get_password() {
            Ok(value) => Ok(Some(SecretString::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(map_keyring_error(error, "odczytać")),
        }
    }

    fn set(&self, key: &str, value: &SecretString) -> Result<(), SecretError> {
        let entry = keyring::Entry::new(&self.service, key)
            .map_err(|error| map_keyring_error(error, "zapisać"))?;
        entry
            .set_password(value.expose())
            .map_err(|error| map_keyring_error(error, "zapisać"))
    }

    fn delete(&self, key: &str) -> Result<(), SecretError> {
        let entry = keyring::Entry::new(&self.service, key)
            .map_err(|error| map_keyring_error(error, "usunąć"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(map_keyring_error(error, "usunąć")),
        }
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

/// Usypiacz między próbami połączenia (wstrzykiwany w testach).
pub trait Sleeper: Send {
    /// Czeka podany czas.
    fn sleep(&mut self, duration: Duration);
}

/// Usypiacz systemowy.
#[derive(Debug, Default, Clone, Copy)]
pub struct ThreadSleeper;

impl Sleeper for ThreadSleeper {
    fn sleep(&mut self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// Opóźnienie przed kolejną próbą: 1 s, 2 s, 4 s, 8 s, 16 s, 30 s, 30 s…
pub fn backoff_delay(attempt: u32) -> Duration {
    let seconds = 1u64.checked_shl(attempt.min(6)).unwrap_or(30).min(30);
    Duration::from_secs(seconds)
}

/// Odstęp po zwróconym błędzie: 4 s, 8 s, 16 s, 30 s, 30 s…
///
/// Pierwsza próba po błędzie czeka dłużej niż ponowienie zerwanego strumienia
/// (issue #759): porcja audio wraca co 100–200 ms, a użytkownik i serwer mają
/// czas usunąć przyczynę, zanim nastąpi kolejne TLS i `PUT`.
pub fn gap_delay(attempt: u32) -> Duration {
    let seconds = 4u64.checked_shl(attempt.min(6)).unwrap_or(30).min(30);
    Duration::from_secs(seconds)
}

/// Parametry wyjścia [`ServerSink`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerSinkConfig {
    /// Adres serwera Icecasta: `https://host` (TLS) albo `host:port` tylko lokalnie (ADR-0115).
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
    /// Transmisja już raz ruszyła: 403/5xx to wtedy stan przejściowy, nie odmowa.
    was_live: bool,
    reconnect_count: usize,
    sleeper: Box<dyn Sleeper>,
    /// Zegar odstępu między próbami połączenia (wstrzykiwany w testach).
    clock: Box<dyn Clock>,
    /// Najwcześniejszy termin kolejnej próby po zwróconym błędzie i ten błąd.
    ///
    /// Wątek wyjścia woła `send` co 100–200 ms; bez odstępu każde wywołanie
    /// powtarzałoby TLS i `PUT` (issue #759).
    next_attempt: Option<(Duration, SinkError)>,
    /// Numer kolejnej próby dla backoffu odstępu (rośnie do porażki, zeruje sukces).
    gap_attempts: u32,
    /// Flaga stopu transmisji: przerywa backoff i blokuje kolejne łączenie.
    cancel: Option<Arc<AtomicBool>>,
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
            was_live: false,
            reconnect_count: 0,
            sleeper: Box::new(ThreadSleeper),
            clock: Box::new(SystemClock::new()),
            next_attempt: None,
            gap_attempts: 0,
            cancel: None,
        }
    }

    /// Podmienia usypiacz między próbami połączenia (testy bez prawdziwego czekania).
    pub fn with_sleeper(mut self, sleeper: impl Sleeper + 'static) -> Self {
        self.sleeper = Box::new(sleeper);
        self
    }

    /// Podmienia zegar odstępu między próbami (testy bez prawdziwego czekania).
    pub fn with_clock(mut self, clock: impl Clock + 'static) -> Self {
        self.clock = Box::new(clock);
        self
    }

    /// Podłącza flagę anulowania (stop transmisji): backoff kończy się po co
    /// najwyżej 100 ms, a kolejne łączenie nie startuje. Bez flagi zachowanie
    /// bez zmian.
    pub fn with_cancel(mut self, cancel: Arc<AtomicBool>) -> Self {
        self.cancel = Some(cancel);
        self
    }

    /// Czy transmisja została anulowana.
    fn cancelled(&self) -> bool {
        self.cancel
            .as_ref()
            .is_some_and(|flag| flag.load(Ordering::SeqCst))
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
        self.was_live = false;
        self.next_attempt = None;
        self.gap_attempts = 0;
        self.state = ServerState::Stopped;
    }

    /// Błąd odstępu, jeśli kolejna próba jest jeszcze wstrzymana; inaczej `None`.
    ///
    /// Zwraca ostatni błąd bez ruszania sieci: stan (np. `Rejected`) zostaje
    /// widoczny, dopóki nie uda się połączyć.
    fn gap_error(&mut self) -> Option<SinkError> {
        let (deadline, error) = self.next_attempt.as_ref()?;
        if self.clock.now() < *deadline {
            return Some(error.clone());
        }
        self.next_attempt = None;
        None
    }

    /// Odkłada kolejną próbę po zwróconym błędzie (odstęp 4 s, 8 s… maks. 30 s).
    fn defer_attempt(&mut self, error: &SinkError) {
        let delay = gap_delay(self.gap_attempts);
        self.gap_attempts = self.gap_attempts.saturating_add(1);
        self.next_attempt = Some((self.clock.now() + delay, error.clone()));
    }

    /// Jedna próba połączenia; aktualizuje stan i zapisuje klienta przy sukcesie.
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
                self.was_live = true;
                self.next_attempt = None;
                self.gap_attempts = 0;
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

    /// Odczekuje backoff (1 s, 2 s, 4 s… maks. 30 s) przed kolejną próbą.
    ///
    /// Z flagą anulowania czeka krokami po najwyżej 100 ms i przerywa po jej
    /// ustawieniu; bez flagi to jedno `sleep` (zachowanie bez zmian).
    fn retry_later(&mut self, retries: &mut usize) -> Result<(), SinkError> {
        self.state = ServerState::Reconnecting;
        self.reconnect_count += 1;
        let delay = backoff_delay(*retries as u32);
        match self.cancel.clone() {
            Some(flag) => {
                let mut left = delay;
                while !left.is_zero() {
                    if flag.load(Ordering::SeqCst) {
                        let error = SinkError::Io("transmisja zatrzymana".into());
                        self.state = map_sink_error(&error);
                        return Err(error);
                    }
                    let step = left.min(Duration::from_millis(100));
                    self.sleeper.sleep(step);
                    left -= step;
                }
            }
            None => self.sleeper.sleep(delay),
        }
        *retries += 1;
        Ok(())
    }
}

impl<E: Mp3Encoder> Sink for ServerSink<E> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let bytes = self.encoder.encode(pcm)?;
        let mut retries = 0usize;
        loop {
            if self.cancelled() {
                let error = SinkError::Io("transmisja zatrzymana".into());
                self.state = map_sink_error(&error);
                return Err(error);
            }
            if self.client.is_none() {
                // Odstęp po zwróconym błędzie: to samo `send` wraca co 100–200 ms,
                // więc bez niego każde wywołanie powtarzałoby TLS i `PUT`.
                if let Some(error) = self.gap_error() {
                    return Err(error);
                }
                // Zły token (401) kończy się od razu, tak samo każdy błąd pierwszego
                // połączenia (adres, certyfikat, odmowa): użytkownik ma go zobaczyć. Po zerwaniu trwającej transmisji Icecast trzyma stare źródło
                // jeszcze ok. 10 s (403), a proxy może oddać 502 — wtedy ponawiamy.
                match self.connect_once() {
                    Ok(()) => {}
                    Err(error) => {
                        if !self.was_live
                            || error == SinkError::Rejected(401)
                            || retries >= self.config.max_reconnects
                        {
                            self.state = map_sink_error(&error);
                            self.defer_attempt(&error);
                            return Err(error);
                        }
                        self.retry_later(&mut retries)?;
                        continue;
                    }
                }
            }
            match self.write_encoded(&bytes) {
                None => {
                    self.state = ServerState::Live;
                    return Ok(());
                }
                Some(error @ SinkError::Rejected(_)) => {
                    self.state = map_sink_error(&error);
                    return Err(error);
                }
                Some(error) => {
                    self.client = None;
                    if retries >= self.config.max_reconnects {
                        self.state = map_sink_error(&error);
                        return Err(error);
                    }
                    self.retry_later(&mut retries)?;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_doubles_and_caps_at_30_seconds() {
        let delays: Vec<u64> = (0..8)
            .map(|attempt| backoff_delay(attempt).as_secs())
            .collect();
        assert_eq!(delays, vec![1, 2, 4, 8, 16, 30, 30, 30]);
    }

    #[test]
    fn gap_starts_at_four_seconds_and_caps_at_30() {
        let delays: Vec<u64> = (0..6).map(|attempt| gap_delay(attempt).as_secs()).collect();
        assert_eq!(delays, vec![4, 8, 16, 30, 30, 30]);
    }

    #[test]
    fn gap_delay_stays_between_four_and_thirty_seconds_for_every_attempt() {
        for attempt in 0..=200 {
            let delay = gap_delay(attempt);
            assert!(
                (Duration::from_secs(4)..=Duration::from_secs(30)).contains(&delay),
                "próba {attempt}: {delay:?}"
            );
        }
    }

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
    fn cancel_interrupts_backoff_and_blocks_reconnect() {
        use std::sync::atomic::AtomicBool;

        #[derive(Clone, Default)]
        struct Steps(Arc<Mutex<Vec<Duration>>>);

        impl Sleeper for Steps {
            fn sleep(&mut self, duration: Duration) {
                self.0.lock().unwrap().push(duration);
            }
        }

        struct NoEncoder;

        impl crate::tunnel::Mp3Encoder for NoEncoder {
            fn encode(&mut self, _pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
                Ok(Vec::new())
            }
        }

        let config = ServerSinkConfig {
            addr: "127.0.0.1:1".into(),
            path: "/live/msza.mp3".into(),
            content_type: "audio/mpeg".into(),
            mode: crate::sink::StreamMode::Voice,
            timeout: Duration::from_millis(100),
            max_reconnects: 8,
        };

        // Bez anulowania: backoff w krokach po najwyżej 100 ms.
        let steps = Steps::default();
        let mut sink = ServerSink::new(config.clone(), SecretString::new("t"), NoEncoder)
            .with_sleeper(steps.clone())
            .with_cancel(Arc::new(AtomicBool::new(false)));
        let mut retries = 0;
        sink.retry_later(&mut retries).expect("backoff");
        let slept = steps.0.lock().unwrap().clone();
        assert_eq!(
            slept.iter().copied().sum::<Duration>(),
            Duration::from_secs(1)
        );
        assert!(
            slept.iter().all(|step| *step <= Duration::from_millis(100)),
            "{slept:?}"
        );
        assert_eq!(retries, 1);

        // Anulowanie: brak czekania i błąd zamiast kolejnej próby.
        let steps = Steps::default();
        let cancel = Arc::new(AtomicBool::new(true));
        let mut sink = ServerSink::new(config, SecretString::new("t"), NoEncoder)
            .with_sleeper(steps.clone())
            .with_cancel(Arc::clone(&cancel));
        let error = sink.retry_later(&mut retries).unwrap_err();
        assert!(matches!(error, SinkError::Io(_)), "{error:?}");
        assert!(
            steps.0.lock().unwrap().is_empty(),
            "anulowanie bez czekania"
        );
        assert!(matches!(sink.state(), ServerState::Error(_)));
    }

    #[test]
    fn successful_connection_clears_the_gap() {
        use crate::clock::ManualClock;
        use crate::sink::StreamMode;
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
        let addr = listener.local_addr().expect("adres").to_string();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("połączenie");
            let mut reader = BufReader::new(stream.try_clone().expect("klon"));
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                    break;
                }
            }
            stream
                .write_all(b"HTTP/1.1 200 OK\r\n\r\n")
                .expect("odpowiedź");
        });

        struct NoEncoder;

        impl Mp3Encoder for NoEncoder {
            fn encode(&mut self, _pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
                Ok(Vec::new())
            }
        }

        let clock = Arc::new(ManualClock::new());
        let mut sink = ServerSink::new(
            ServerSinkConfig {
                addr,
                path: "/live/msza.mp3".into(),
                content_type: "audio/mpeg".into(),
                mode: StreamMode::Voice,
                timeout: Duration::from_secs(2),
                max_reconnects: 0,
            },
            SecretString::new("t"),
            NoEncoder,
        )
        .with_clock(Arc::clone(&clock));

        // Odstęp po wcześniejszych porażkach byłby już 2 s.
        sink.next_attempt = Some((Duration::from_secs(2), SinkError::Rejected(401)));
        sink.gap_attempts = 2;
        sink.connect_once().expect("połączenie");
        assert!(
            sink.next_attempt.is_none(),
            "udane połączenie kasuje odstęp"
        );
        assert_eq!(sink.gap_attempts, 0, "backoff odstępu startuje od nowa");
        server.join().expect("wątek serwera");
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

    #[test]
    fn os_secret_store_maps_no_entry() {
        // Brak wpisu to nie błąd, ale komunikat nadal nie zawiera sekretu.
        let missing = map_keyring_error(keyring::Error::NoEntry, "odczytać");
        assert!(missing.0.contains("brak wpisu"), "{missing}");

        let failed = map_keyring_error(keyring::Error::BadEncoding(vec![1, 2, 3]), "zapisać");
        assert!(failed.0.contains("nie udało się zapisać"), "{failed}");
        assert!(
            !failed.0.contains("1, 2, 3"),
            "błąd nie może zdradzać danych"
        );

        // Debug magazynu pokazuje tylko nazwę usługi.
        let store = OsSecretStore::new("test-service");
        let debug = format!("{store:?}");
        assert!(debug.contains("OsSecretStore"));
        assert!(debug.contains("test-service"));
        assert_eq!(
            OsSecretStore::default(),
            OsSecretStore::new(DEFAULT_KEYRING_SERVICE)
        );
    }

    #[test]
    #[ignore = "wymaga działającego systemowego pęku kluczy (Credential Manager / Secret Service / Keychain)"]
    fn os_secret_store_roundtrip_with_system_keyring() {
        let store = OsSecretStore::new(format!(
            "{DEFAULT_KEYRING_SERVICE}.test-{}",
            std::process::id()
        ));
        let secret = SecretString::new("wartość-testowa");
        store.set("probe", &secret).expect("zapis do pęku kluczy");
        assert_eq!(store.get("probe").expect("odczyt"), Some(secret));
        store.delete("probe").expect("usunięcie");
        assert_eq!(store.get("probe").expect("odczyt po usunięciu"), None);
        // Usunięcie nieistniejącego wpisu nie jest błędem.
        store.delete("probe").expect("ponowne usunięcie");
    }
}
