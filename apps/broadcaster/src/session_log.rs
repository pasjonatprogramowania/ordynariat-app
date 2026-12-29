//! Dziennik sesji (ADR-0146): ślad każdego fragmentu mowy przez kroki potoku.
//!
//! Te same dane idą do pliku JSON Lines (jedna linia = jedno zdarzenie, zapis od razu)
//! i do listy ostatnich fragmentów w oknie. Dziennik jest jeden na proces, tak jak jedna
//! jest transmisja; bez [`start`] wszystkie funkcje nic nie robią.

use serde::Serialize;
use serde_json::{Value, json};
use std::cell::Cell;
use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{SyncSender, TrySendError, sync_channel};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

/// Ile ostatnich fragmentów pokazuje okno.
const ROWS: usize = 50;
/// Ile sesji zostaje na dysku.
const KEPT_SESSIONS: usize = 10;
/// Ile wierszy czeka na zapis, zanim dziennik zacznie je gubić.
const LOG_QUEUE: usize = 256;

/// Krok, na którym jest fragment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Wycięty z dźwięku, czeka na rozpoznanie albo jest rozpoznawany.
    Caught,
    /// Rozpoznany, czeka na tłumaczenie.
    Heard,
    /// Przetłumaczony, czeka na głos.
    Translated,
    /// Ma pierwszy dźwięk, czeka na swoją kolej.
    Voiced,
    /// Jego dźwięk wychodzi z bufora.
    Playing,
    /// Cały dźwięk wyszedł z bufora. Tunel i strona słuchacza dodają jeszcze swoje opóźnienie.
    Sent,
    /// Bez treści: cisza, śpiew, szum.
    Silent,
    /// Wycofany pauzą.
    Paused,
    /// Zgubiony, bo kolejka była pełna albo czekał za długo.
    Dropped,
    /// Błąd silnika.
    Failed,
}

/// Jeden fragment mowy; czasy w milisekundach, `caught_ms` od początku sesji.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Row {
    pub id: u64,
    pub state: State,
    pub caught_ms: u64,
    pub speech_ms: u64,
    pub source: String,
    pub translated: String,
    pub language: String,
    pub stt_ms: u64,
    pub mt_ms: u64,
    pub tts_ms: u64,
    /// Od końca wypowiedzi do pierwszego dźwięku na wyjściu.
    pub delay_ms: Option<u64>,
    pub note: String,
}

struct Session {
    started: Instant,
    path: Option<PathBuf>,
    writer: Option<LogWriter>,
    /// Wiersze odrzucone, bo kolejka do pisarza była pełna.
    dropped: u64,
    audio: Option<(BufWriter<File>, u32)>,
    rows: VecDeque<Row>,
}

/// Pisarz dziennika na osobnym wątku: dysk nie blokuje wątku mikrofonu.
struct LogWriter {
    sender: SyncSender<String>,
    handle: Option<thread::JoinHandle<()>>,
}

impl LogWriter {
    fn spawn<W: Write + Send + 'static>(mut writer: W) -> io::Result<Self> {
        let (sender, receiver) = sync_channel::<String>(LOG_QUEUE);
        let handle = thread::Builder::new()
            .name("dziennik-sesji".to_string())
            .spawn(move || {
                while let Ok(line) = receiver.recv() {
                    // Pełny dysk nie może zatrzymać mszy: dziennik milknie, transmisja trwa.
                    if writeln!(writer, "{line}").is_err() {
                        break;
                    }
                }
                let _ = writer.flush();
            })?;
        Ok(Self {
            sender,
            handle: Some(handle),
        })
    }

    /// Zamyka kolejkę i czeka, aż pisarz zapisze wszystkie wiersze.
    fn finish(mut self) {
        drop(self.sender);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

thread_local! {
    /// Fragment, nad którym pracuje ten wątek: silnik nie zna jego numeru.
    static CURRENT: Cell<u64> = const { Cell::new(0) };
}

fn lock() -> MutexGuard<'static, Option<Session>> {
    SESSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Milisekundy do dziennika.
pub fn ms(time: Duration) -> u64 {
    u64::try_from(time.as_millis()).unwrap_or(u64::MAX)
}

impl Session {
    fn line(&self, event: &str, id: Option<u64>, data: Value) -> String {
        let mut line = json!({ "t": ms(self.started.elapsed()), "event": event });
        if let Some(id) = id {
            line["id"] = json!(id);
        }
        if let (Some(line), Value::Object(data)) = (line.as_object_mut(), data) {
            line.extend(data);
        }
        line.to_string()
    }

    /// Zapisuje koniec sesji i czeka na pisarza, także przy pełnej kolejce.
    fn close(&mut self) {
        if let Some(writer) = self.writer.take() {
            if self.dropped > 0 {
                let note = self.line("log_dropped", None, json!({ "count": self.dropped }));
                let _ = writer.sender.send(note);
            }
            let _ = writer.sender.send(self.line("stop", None, Value::Null));
            writer.finish();
        }
    }

    fn write(&mut self, event: &str, id: Option<u64>, data: Value) {
        let line = self.line(event, id, data);
        let mut disconnected = false;
        if let Some(writer) = &self.writer {
            if self.dropped > 0 {
                let note = self.line("log_dropped", None, json!({ "count": self.dropped }));
                match writer.sender.try_send(note) {
                    Ok(()) => self.dropped = 0,
                    Err(TrySendError::Full(_)) => {
                        self.dropped += 1;
                        return;
                    }
                    Err(TrySendError::Disconnected(_)) => {
                        disconnected = true;
                    }
                }
            }
            if !disconnected {
                match writer.sender.try_send(line) {
                    Ok(()) => {}
                    Err(TrySendError::Full(_)) => self.dropped += 1,
                    Err(TrySendError::Disconnected(_)) => disconnected = true,
                }
            }
        }
        if disconnected {
            self.writer = None;
        }
    }
}

/// Zaczyna sesję. `folder` = gdzie zapisać `<name>.jsonl`; bez niego działa tylko lista.
///
/// Lista działa także wtedy, gdy pliku nie da się utworzyć; błąd wraca do wywołującego.
pub fn start(folder: Option<&Path>, name: &str, header: Value) -> io::Result<()> {
    stop();
    let opened = folder.map(|folder| {
        std::fs::create_dir_all(folder)?;
        remove_old(folder);
        let path = folder.join(format!("{name}.jsonl"));
        Ok::<_, io::Error>((File::create(&path)?, path))
    });
    let (opened, mut error) = match opened.transpose() {
        Ok(file) => (file, None),
        Err(error) => (None, Some(error)),
    };
    let (writer, path) = match opened {
        Some((file, path)) => match LogWriter::spawn(file) {
            Ok(writer) => (Some(writer), Some(path)),
            Err(failure) => {
                error = Some(failure);
                (None, Some(path))
            }
        },
        None => (None, None),
    };
    let mut session = Session {
        started: Instant::now(),
        path,
        writer,
        dropped: 0,
        audio: None,
        rows: VecDeque::with_capacity(ROWS),
    };
    session.write("start", None, header);
    *lock() = Some(session);
    error.map_or(Ok(()), Err)
}

/// Zostawia miejsce na nową sesję: usuwa najstarsze pliki, które zapisał dziennik.
/// Plik otwarty w innym programie zostaje do następnego razu i nie blokuje nowej sesji.
fn remove_old(folder: &Path) {
    let mut logs: Vec<PathBuf> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "jsonl"))
        .collect();
    // Nazwa zaczyna się od daty, więc kolejność nazw to kolejność sesji.
    logs.sort();
    let extra = (logs.len() + 1).saturating_sub(KEPT_SESSIONS);
    for log in logs.drain(..extra) {
        // Dziennik znika po dźwięku: bez niego nikt nie posprzątałby już nagrania.
        let audio = log.with_extension("wav");
        if !audio.exists() || std::fs::remove_file(audio).is_ok() {
            let _ = std::fs::remove_file(log);
        }
    }
}

/// Dołącza zapis dźwięku z wejścia (WAV obok dziennika).
pub fn record_audio(sample_rate: u32) -> io::Result<()> {
    let mut session = lock();
    let Some(session) = session.as_mut() else {
        return Ok(());
    };
    let Some(path) = &session.path else {
        return Ok(());
    };
    let mut file = BufWriter::new(File::create(path.with_extension("wav"))?);
    file.write_all(&wav_header(sample_rate, u32::MAX))?;
    session.audio = Some((file, sample_rate));
    Ok(())
}

/// Nagłówek WAV PCM16 mono; `u32::MAX` = długość jeszcze nieznana.
fn wav_header(sample_rate: u32, data: u32) -> [u8; 44] {
    let mut header = [0u8; 44];
    header[..4].copy_from_slice(b"RIFF");
    header[4..8].copy_from_slice(&data.saturating_add(36).to_le_bytes());
    header[8..16].copy_from_slice(b"WAVEfmt ");
    header[16..20].copy_from_slice(&16u32.to_le_bytes());
    header[20..22].copy_from_slice(&1u16.to_le_bytes());
    header[22..24].copy_from_slice(&1u16.to_le_bytes());
    header[24..28].copy_from_slice(&sample_rate.to_le_bytes());
    header[28..32].copy_from_slice(&(sample_rate * 2).to_le_bytes());
    header[32..34].copy_from_slice(&2u16.to_le_bytes());
    header[34..36].copy_from_slice(&16u16.to_le_bytes());
    header[36..40].copy_from_slice(b"data");
    header[40..].copy_from_slice(&data.to_le_bytes());
    header
}

/// Dopisuje próbki z wejścia, jeśli włączono zapis dźwięku.
pub fn audio(samples: &[f32]) {
    let mut session = lock();
    let Some(session) = session.as_mut() else {
        return;
    };
    let Some((file, _)) = session.audio.as_mut() else {
        return;
    };
    let written = samples.iter().try_for_each(|sample| {
        let sample = (sample.clamp(-1.0, 1.0) * 32767.0) as i16;
        file.write_all(&sample.to_le_bytes())
    });
    if written.is_err() {
        session.audio = None;
    }
}

/// Kończy sesję i domyka pliki.
pub fn stop() {
    let Some(mut session) = lock().take() else {
        return;
    };
    session.close();
    if let Some((mut file, sample_rate)) = session.audio {
        let _ = (|| {
            let length = file.stream_position()?.saturating_sub(44);
            file.seek(SeekFrom::Start(0))?;
            file.write_all(&wav_header(
                sample_rate,
                length.try_into().unwrap_or(u32::MAX),
            ))?;
            file.flush()
        })();
    }
}

/// Plik trwającej sesji.
pub fn path() -> Option<PathBuf> {
    lock().as_ref().and_then(|session| session.path.clone())
}

/// Ostatnie fragmenty, od najstarszego.
pub fn rows() -> Vec<Row> {
    lock()
        .as_ref()
        .map(|session| session.rows.iter().cloned().collect())
        .unwrap_or_default()
}

/// Nowy fragment mowy; zwraca jego numer.
pub fn caught(speech: Duration, level: f32) -> u64 {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    if let Some(session) = lock().as_mut() {
        if session.rows.len() == ROWS {
            session.rows.pop_front();
        }
        session.rows.push_back(Row {
            id,
            state: State::Caught,
            caught_ms: ms(session.started.elapsed()),
            speech_ms: ms(speech),
            source: String::new(),
            translated: String::new(),
            language: String::new(),
            stt_ms: 0,
            mt_ms: 0,
            tts_ms: 0,
            delay_ms: None,
            note: String::new(),
        });
        session.write(
            "caught",
            Some(id),
            json!({ "speech_ms": ms(speech), "level": level }),
        );
    }
    id
}

/// Fragment przeszedł na następny krok; `change` dopisuje to, co ten krok ustalił.
pub fn step(id: u64, state: State, change: impl FnOnce(&mut Row)) {
    let mut session = lock();
    let Some(session) = session.as_mut() else {
        return;
    };
    let now = ms(session.started.elapsed());
    let Some(row) = session.rows.iter_mut().find(|row| row.id == id) else {
        return;
    };
    row.state = state;
    if state == State::Playing {
        row.delay_ms = Some(now.saturating_sub(row.caught_ms));
    }
    change(row);
    let data = json!(row);
    session.write("step", Some(id), data);
}

/// Wątek zaczyna pracę nad fragmentem: [`event`] i [`language`] z silnika dotyczą jego.
pub fn work_on(id: u64) {
    CURRENT.set(id);
}

/// Język, w którym silnik rozpoznał bieżący fragment.
pub fn language(code: &str) {
    if let Some(session) = lock().as_mut()
        && let Some(row) = session.rows.iter_mut().find(|row| row.id == CURRENT.get())
    {
        code.clone_into(&mut row.language);
    }
}

/// Dowolne zdarzenie, np. poziom dźwięku albo przeniesienie silnika.
pub fn event(name: &str, data: Value) {
    if let Some(session) = lock().as_mut() {
        let id = Some(CURRENT.get()).filter(|id| *id != 0);
        session.write(name, id, data);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, Sender, channel};

    /// Plik, którego pierwszy zapis czeka na zwolnienie: symuluje wolny dysk.
    struct BlockingWriter {
        file: File,
        started: Sender<()>,
        release: Receiver<()>,
        blocked: bool,
    }

    impl Write for BlockingWriter {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            if !self.blocked {
                self.blocked = true;
                let _ = self.started.send(());
                let _ = self.release.recv();
            }
            self.file.write(buf)
        }

        fn flush(&mut self) -> io::Result<()> {
            self.file.flush()
        }
    }

    #[test]
    fn a_blocked_disk_does_not_block_writes_and_stop_flushes_in_order() {
        let path = std::env::temp_dir().join(format!(
            "nadawca-dziennik-wolny-{}.jsonl",
            std::process::id()
        ));
        let file = File::create(&path).unwrap();
        let (started_tx, started_rx) = channel();
        let (release_tx, release_rx) = channel();
        let writer = LogWriter::spawn(BlockingWriter {
            file,
            started: started_tx,
            release: release_rx,
            blocked: false,
        })
        .unwrap();
        let mut session = Session {
            started: Instant::now(),
            path: Some(path.clone()),
            writer: Some(writer),
            audio: None,
            rows: VecDeque::new(),
            dropped: 0,
        };
        session.write("start", None, Value::Null);
        started_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("pisarz nie stanął na pierwszym zapisie");
        let began = Instant::now();
        for number in 0..10u64 {
            session.write("event", Some(number), json!({ "number": number }));
        }
        assert!(
            began.elapsed() < Duration::from_millis(200),
            "write czekał na dysk"
        );
        release_tx.send(()).unwrap();
        session.close();
        let text = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        let events: Vec<String> = text
            .lines()
            .map(|line| {
                let value: Value = serde_json::from_str(line).unwrap();
                value["event"].as_str().unwrap().to_string()
            })
            .collect();
        let mut expected = vec!["start".to_string()];
        expected.extend((0..10).map(|_| "event".to_string()));
        expected.push("stop".to_string());
        assert_eq!(events, expected);
    }

    #[test]
    fn a_full_queue_still_ends_with_the_dropped_count_and_stop() {
        let path = std::env::temp_dir().join(format!(
            "nadawca-dziennik-pelny-{}.jsonl",
            std::process::id()
        ));
        let (started_tx, started_rx) = channel();
        let (release_tx, release_rx) = channel();
        let writer = LogWriter::spawn(BlockingWriter {
            file: File::create(&path).unwrap(),
            started: started_tx,
            release: release_rx,
            blocked: false,
        })
        .unwrap();
        let mut session = Session {
            started: Instant::now(),
            path: Some(path.clone()),
            writer: Some(writer),
            audio: None,
            rows: VecDeque::new(),
            dropped: 0,
        };
        // Pisarz musi już stać na zapisie, inaczej zwolni miejsce w pełnej kolejce i zmieni licznik.
        session.write("event", Some(0), Value::Null);
        started_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("pisarz nie stanął na pierwszym zapisie");
        for number in 0..LOG_QUEUE as u64 + 50 {
            session.write("event", Some(number), Value::Null);
        }
        let lost = session.dropped;
        assert_eq!(lost, 50);
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            release_tx.send(()).unwrap();
        });
        session.close();
        release.join().unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        let last: Vec<Value> = text
            .lines()
            .rev()
            .take(2)
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(last[0]["event"], "stop");
        assert_eq!(last[1]["event"], "log_dropped");
        assert_eq!(last[1]["count"], lost);
    }
}
