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
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Ile ostatnich fragmentów pokazuje okno.
const ROWS: usize = 50;
/// Ile sesji zostaje na dysku.
const KEPT_SESSIONS: usize = 10;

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
    log: Option<File>,
    audio: Option<(BufWriter<File>, u32)>,
    rows: VecDeque<Row>,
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
    fn write(&mut self, event: &str, id: Option<u64>, data: Value) {
        let Some(log) = self.log.as_mut() else { return };
        let mut line = json!({ "t": ms(self.started.elapsed()), "event": event });
        if let Some(id) = id {
            line["id"] = json!(id);
        }
        if let (Some(line), Value::Object(data)) = (line.as_object_mut(), data) {
            line.extend(data);
        }
        // Pełny dysk nie może zatrzymać mszy: dziennik milknie, transmisja trwa.
        if writeln!(log, "{line}").is_err() {
            self.log = None;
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
    let (file, error) = match opened.transpose() {
        Ok(file) => (file, None),
        Err(error) => (None, Some(error)),
    };
    let (log, path) = file.unzip();
    let mut session = Session {
        started: Instant::now(),
        path,
        log,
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
    session.write("stop", None, Value::Null);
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
