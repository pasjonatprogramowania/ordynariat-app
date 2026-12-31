//! Testy silnika transmisji na żywo (issue #661, wycinek 1): źródło PCM, wątek
//! przechwytywania, kolejka drop-oldest do wyjścia, snapshot, stop i pauza.
//!
//! Wyjście to prawdziwy `TunnelServer` na `127.0.0.1` z atrapą enkodera; testy
//! synchronizują się kanałami i terminami, bez `sleep` jako dowodu.

use broadcaster::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad};
use broadcaster::gemini_live::{StreamingStt, TranscriptEvent};
use broadcaster::live::{LiveBroadcast, LiveMode, PcmSource, Reopen, StreamingFactory};
use broadcaster::mp3_sidecar::{EncoderKind, Mp3SidecarConfig, SidecarMp3Encoder};
use broadcaster::pipeline::{EngineError, Engines, Languages, Mode, Stt, Translator, Tts};
use broadcaster::server_sink::{SecretString, ServerSink, ServerSinkConfig, Sleeper};
use broadcaster::session::BroadcastSlot;
use broadcaster::sink::{MemorySink, Sink, SinkError, StreamMode};
use broadcaster::tunnel::{Mp3Encoder, TunnelServer};
use broadcaster::voice::VoiceConfig;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

/// Górny limit oczekiwania na zdarzenie w teście (nigdy nie jest usypianiem).
const DEADLINE: Duration = Duration::from_secs(5);

/// Odstęp odpytania migawki: krótkie parkowanie zamiast ciasnej pętli, która
/// zajmuje procesor i głodzi wątki transmisji.
const POLL: Duration = Duration::from_millis(1);

/// Czeka na warunek bez usypiania; po terminie podaje, czego nie doczekano.
fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    wait_for(what, || condition().then_some(()));
}

/// Czeka, aż `probe` zwróci wartość, i zwraca ją z tego samego odczytu.
///
/// Warunek i wynik pochodzą z jednego odczytu migawki, więc przejściowy stan
/// (np. ostrzeżenie o ciszy wejścia) nie podmieni sprawdzanego komunikatu.
fn wait_for<T>(what: &str, mut probe: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + DEADLINE;
    loop {
        if let Some(value) = probe() {
            return value;
        }
        assert!(Instant::now() < deadline, "nie doczekano: {what}");
        thread::park_timeout(POLL);
    }
}

/// Czas od początku mowy do pierwszego tekstu: usługa potrzebuje co najmniej ok. 0,8 s.
fn time_of_first_text() {
    let speaking = Instant::now();
    wait_until("pierwszy tekst nowej mowy", || {
        speaking.elapsed() >= Duration::from_millis(800)
    });
}

fn tone(rms: f32, samples: usize) -> Vec<f32> {
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..samples)
        .map(|i| (i as f32 / 7.0).sin() * amplitude)
        .collect()
}

/// Jedna wypowiedź: 1 s mowy + 1,2 s ciszy (VAD emituje jeden segment).
fn utterance() -> Vec<f32> {
    let mut samples = tone(0.08, SAMPLE_RATE as usize);
    samples.extend(tone(0.001, (1.2 * SAMPLE_RATE as f32) as usize));
    samples
}

// ---------------------------------------------------------------------------
// Źródła PCM
// ---------------------------------------------------------------------------

/// Ciągły ton: `samples_left` próbek, potem pustka.
struct ToneSource {
    samples_left: usize,
}

impl ToneSource {
    fn new(samples_left: usize) -> Self {
        Self { samples_left }
    }
}

impl PcmSource for ToneSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let count = self.samples_left.min(max).min(1600);
        self.samples_left -= count;
        tone(0.3, count)
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Cisza: nic nie jest gotowe (strumień podtrzymuje keep-alive).
struct SilentSource;

impl PcmSource for SilentSource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Skrypt próbek podawany porcjami, potem pustka.
struct ScriptedSource {
    data: Vec<f32>,
    position: usize,
}

impl ScriptedSource {
    fn new(data: Vec<f32>) -> Self {
        Self { data, position: 0 }
    }
}

impl PcmSource for ScriptedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let end = (self.position + max.min(1600)).min(self.data.len());
        let samples = self.data[self.position..end].to_vec();
        self.position = end;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Czas odczytu porcji 1600 próbek przy 16 kHz: tyle trwa mikrofon.
const REAL_TIME_READ: Duration = Duration::from_millis(100);

/// Ton w czasie rzeczywistym: wejście nie milknie, więc ostrzeżenie o ciszy
/// (po 2 s bez próbek) nie podmienia stanu, który test sprawdza.
struct RealTimeTone {
    rms: f32,
}

impl PcmSource for RealTimeTone {
    fn read(&mut self, max: usize) -> Vec<f32> {
        thread::sleep(REAL_TIME_READ);
        tone(self.rms, max.min(1600))
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Skrypt próbek, potem cichy ton w czasie rzeczywistym bez końca.
struct ScriptThenQuiet {
    script: Vec<f32>,
    position: usize,
    quiet: RealTimeTone,
}

impl ScriptThenQuiet {
    fn new(script: Vec<f32>) -> Self {
        Self {
            script,
            position: 0,
            quiet: RealTimeTone { rms: 0.001 },
        }
    }
}

impl PcmSource for ScriptThenQuiet {
    fn read(&mut self, max: usize) -> Vec<f32> {
        if self.position >= self.script.len() {
            return self.quiet.read(max);
        }
        let end = (self.position + max.min(1600)).min(self.script.len());
        let samples = self.script[self.position..end].to_vec();
        self.position = end;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Okres zrywu mowy: 0,8 s mowy i 0,5 s ciszy przy 16 kHz.
const BURST_PERIOD: usize = 20_800;
/// Początek okresu, w którym trwa mowa (pozostała część to zera).
const BURST_SPEECH: usize = 12_800;

/// Mowa w zrywach, bez końca, w czasie rzeczywistym: 0,8 s tonu, 0,5 s zer, i tak
/// w kółko. Zera to niepuste odczyty, więc wejście nie milknie (brak ostrzeżenia
/// o ciszy i brak keep-alive omijającego VAD), a VAD zamyka segment po 400 ms
/// ciszy, czyli co ok. 1,2 s. Jedyne wysyłki wyjścia to te segmenty.
struct SpeechBursts {
    position: usize,
}

impl PcmSource for SpeechBursts {
    fn read(&mut self, max: usize) -> Vec<f32> {
        thread::sleep(REAL_TIME_READ);
        let count = max.min(1600);
        let mut samples = tone(0.3, count);
        for (offset, sample) in samples.iter_mut().enumerate() {
            if (self.position + offset) % BURST_PERIOD >= BURST_SPEECH {
                *sample = 0.0;
            }
        }
        self.position += count;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Źródło rampy w małych, nieregularnych porcjach w czasie rzeczywistym: co piąta
/// porcja spóźnia się o 20 ms, jak mikrofon, który nie oddaje próbek na żądanie.
struct RealTimeRampSource {
    data: Vec<f32>,
    position: usize,
    reads: usize,
    started: Instant,
}

impl PcmSource for RealTimeRampSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let count = 160.min(max).min(self.data.len() - self.position);
        if count == 0 {
            return Vec::new();
        }
        let extra_ms = if self.reads.is_multiple_of(5) { 20 } else { 0 };
        self.reads += 1;
        let samples = self.data[self.position..self.position + count].to_vec();
        self.position += count;
        // Do wyznaczonej chwili, nie o stały czas: macOS w CI śpi dłużej, niż prosimy.
        let due = self.started
            + Duration::from_micros(self.position as u64 * 1_000 / 16)
            + Duration::from_millis(extra_ms);
        thread::sleep(due.saturating_duration_since(Instant::now()));
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Po `reads_left` odczytach zgłasza utratę urządzenia.
struct ErrorAfterSource {
    reads_left: usize,
}

impl PcmSource for ErrorAfterSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        if self.reads_left == 0 {
            return Vec::new();
        }
        self.reads_left -= 1;
        tone(0.2, max.min(1600))
    }

    fn error(&self) -> Option<String> {
        (self.reads_left == 0).then(|| "urządzenie wejściowe zostało odłączone".to_string())
    }
}

// ---------------------------------------------------------------------------
// Wyjście: prawdziwy TunnelServer + atrapa enkodera
// ---------------------------------------------------------------------------

/// Atrapa enkodera: liczy porcje i zgłasza zwolnienie przy `Drop`.
struct FakeEncoder {
    encoded: Arc<AtomicUsize>,
    stopped: Arc<AtomicBool>,
}

impl FakeEncoder {
    fn new(stopped: Arc<AtomicBool>) -> Self {
        Self {
            encoded: Arc::new(AtomicUsize::new(0)),
            stopped,
        }
    }
}

impl Mp3Encoder for FakeEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        self.encoded.fetch_add(1, Ordering::SeqCst);
        Ok(format!("mp3:{};", pcm.len()).into_bytes())
    }
}

impl Drop for FakeEncoder {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

/// Wyjście do wbudowanego serwera tunelu; serwer zostaje w teście do odczytu.
struct TestTunnelSink<E: Mp3Encoder> {
    server: Arc<TunnelServer>,
    encoder: E,
}

impl<E: Mp3Encoder> TestTunnelSink<E> {
    fn new(server: Arc<TunnelServer>, encoder: E) -> Self {
        Self { server, encoder }
    }
}

impl<E: Mp3Encoder> Sink for TestTunnelSink<E> {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let bytes = self.encoder.encode(pcm)?;
        self.server.broadcast(&bytes);
        Ok(())
    }
}

/// Wyjście przekazujące porcje próbek do testu.
struct ChannelSink(mpsc::Sender<Vec<f32>>);

impl Sink for ChannelSink {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let _ = self.0.send(pcm.to_vec());
        Ok(())
    }
}

/// Wyjście: pierwsza wysyłka odrzucona (401), druga czeka na zwolnienie, reszta OK.
struct GatedRejectSink {
    calls: usize,
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
}

impl Sink for GatedRejectSink {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        self.calls += 1;
        match self.calls {
            1 => Err(SinkError::Rejected(401)),
            2 => {
                let _ = self.entered.send(());
                let _ = self.release.recv();
                Ok(())
            }
            _ => Ok(()),
        }
    }
}

/// Klient HTTP tunelu (jak w `tests/tunnel.rs`).
fn request(addr: SocketAddr, path: &str) -> TcpStream {
    let mut stream = TcpStream::connect(addr).expect("połączenie");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .expect("limit czasu odczytu");
    write!(stream, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").expect("żądanie");
    stream.flush().expect("wysłanie żądania");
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

/// Podłącza słuchacza i zwraca strumień po nagłówkach.
fn listener(server: &TunnelServer) -> TcpStream {
    let mut stream = request(server.addr(), server.path());
    assert!(read_headers(&mut stream).starts_with("HTTP/1.1 200"));
    wait_until("rejestracja słuchacza", || server.listener_count() == 1);
    stream
}

// ---------------------------------------------------------------------------
// Atrapy silników
// ---------------------------------------------------------------------------

struct FakeStt;

impl Stt for FakeStt {
    fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        Ok("Ave Maria".into())
    }
}

struct FakeTranslator;

impl Translator for FakeTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        Ok("Zdrowaś Mario".into())
    }
}

struct FakeTts;

impl Tts for FakeTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        Ok(tone(0.2, 1600))
    }
}

fn engines_with(
    stt: impl Stt + Send + 'static,
    translator: impl Translator + Send + 'static,
    tts: impl Tts + Send + 'static,
) -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(stt),
        translator: Box::new(translator),
        tts: Box::new(tts),
    }
}

fn fake_engines() -> Engines {
    engines_with(FakeStt, FakeTranslator, FakeTts)
}

/// Strumień jest tylko w trybie online, a ten ma inny podział na wypowiedzi niż lokalny.
fn online(engines: Engines) -> Engines {
    Engines {
        mode: Mode::Online,
        ..engines
    }
}

fn languages() -> Languages {
    Languages {
        source: "fr".into(),
        target: "pl".into(),
    }
}

// ---------------------------------------------------------------------------
// Testy
// ---------------------------------------------------------------------------

#[test]
fn voice_mode_sends_bytes_to_listener() {
    let server = Arc::new(TunnelServer::start("tok-voice", 2).expect("serwer tunelu"));
    let mut client = listener(&server);
    let slot = BroadcastSlot::new();
    let stopped = Arc::new(AtomicBool::new(false));
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SpeechBursts { position: 0 })),
        LiveMode::Voice(VoiceConfig::default()),
        TestTunnelSink::new(Arc::clone(&server), FakeEncoder::new(Arc::clone(&stopped))),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji głosu");

    let chunk = read_chunk(&mut client);
    assert!(!chunk.is_empty(), "słuchacz dostał puste bajty");
    wait_until("poziom wejścia w migawce", || {
        live.snapshot().input_rms > 0.0
    });
    live.stop();
}

/// Skrypt za cichy dla VAD; dopiero oczyszczanie robi z niego mowę.
struct CleanedSource(ScriptedSource);

impl PcmSource for CleanedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.0.read(max)
    }

    fn error(&self) -> Option<String> {
        self.0.error()
    }

    fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
        for sample in samples {
            *sample *= 1000.0;
        }
        None
    }
}

#[test]
fn machine_mode_recognizes_cleaned_sound_and_meters_the_raw_input() {
    let quiet: Vec<f32> = utterance().iter().map(|sample| sample / 1000.0).collect();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(CleanedSource(ScriptedSource::new(quiet)))),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji maszynowej");

    let mut loudest = 0.0f32;
    wait_until("tekst z oczyszczonego dźwięku", || {
        let snapshot = live.snapshot();
        loudest = loudest.max(snapshot.input_rms);
        snapshot.last_text.as_deref() == Some("Ave Maria")
    });
    assert!(
        loudest < 0.001,
        "wskaźnik pokazuje dźwięk po filtrze: {loudest}"
    );
    live.stop();
}

/// Do rozpoznawania idzie mowa w ciągłym szumie, do wykrywania mowy sam głos.
struct NoisySource(ScriptedSource);

impl PcmSource for NoisySource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.0.read(max)
    }

    fn error(&self) -> Option<String> {
        self.0.error()
    }

    fn clean(&mut self, samples: &mut [f32]) -> Option<Vec<f32>> {
        let voice = samples.to_vec();
        samples.fill(0.5);
        Some(voice)
    }
}

/// Oddaje najgłośniejszą próbkę każdej wypowiedzi.
struct LoudestStt(mpsc::Sender<f32>);

impl Stt for LoudestStt {
    fn transcribe(&mut self, pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        let _ = self.0.send(pcm.iter().copied().fold(0.0, f32::max));
        Ok("Ave Maria".into())
    }
}

#[test]
fn noise_for_recognition_does_not_hide_the_end_of_speech() {
    let (loudest_tx, loudest_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(NoisySource(ScriptedSource::new(utterance())))),
        LiveMode::Machine {
            engines: engines_with(LoudestStt(loudest_tx), FakeTranslator, FakeTts),
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji maszynowej");

    let loudest = loudest_rx
        .recv_timeout(Duration::from_secs(5))
        .expect("koniec mowy wykryty mimo szumu");
    assert_eq!(loudest, 0.5, "rozpoznawanie dostało sam głos");
    live.stop();
}

#[test]
fn machine_mode_sends_bytes_and_shows_text() {
    let server = Arc::new(TunnelServer::start("tok-machine", 2).expect("serwer tunelu"));
    let mut client = listener(&server);
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptedSource::new(utterance()))),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        TestTunnelSink::new(
            Arc::clone(&server),
            FakeEncoder::new(Arc::new(AtomicBool::new(false))),
        ),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji maszynowej");

    let chunk = read_chunk(&mut client);
    assert!(!chunk.is_empty(), "słuchacz dostał puste bajty");
    // Tekst i tłumaczenie z jednej migawki: wypowiedź zapisuje je razem.
    let ready = wait_for("ostatni rozpoznany tekst", || {
        let snapshot = live.snapshot();
        (snapshot.last_text.as_deref() == Some("Ave Maria")).then_some(snapshot)
    });
    assert_eq!(ready.last_translation.as_deref(), Some("Zdrowaś Mario"));
    live.stop();
}

#[test]
fn silence_keeps_the_stream_alive_in_both_modes() {
    for mode in ["voice", "machine"] {
        let server = Arc::new(TunnelServer::start("tok-silence", 2).expect("serwer tunelu"));
        let mut client = listener(&server);
        let slot = BroadcastSlot::new();
        let live_mode = match mode {
            "voice" => LiveMode::Voice(VoiceConfig::default()),
            _ => LiveMode::Machine {
                engines: fake_engines(),
                languages: languages(),
                streaming: None,
            },
        };
        let live = LiveBroadcast::start(
            &slot,
            || Ok(Box::new(SilentSource)),
            live_mode,
            TestTunnelSink::new(
                Arc::clone(&server),
                FakeEncoder::new(Arc::new(AtomicBool::new(false))),
            ),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        )
        .expect("start transmisji ciszy");

        // Same zera, ale strumień nie może zamilknąć: dwie niepuste porcje.
        let first = read_chunk(&mut client);
        let second = read_chunk(&mut client);
        assert!(!first.is_empty(), "{mode}: pierwsza porcja pusta");
        assert!(!second.is_empty(), "{mode}: strumień zamilknął");
        live.stop();
    }
}

#[test]
fn late_microphone_chunks_are_not_padded_with_silence() {
    // 1,5 s rampy: każda próbka niezerowa, więc wstawiona cisza jest widoczna.
    let ramp: Vec<f32> = (0..24_000).map(|i| (i + 1) as f32 / 24_000.0).collect();
    let source = RealTimeRampSource {
        data: ramp.clone(),
        position: 0,
        reads: 0,
        started: Instant::now(),
    };
    let (frames_tx, frames_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(source)),
        LiveMode::Voice(VoiceConfig::default()),
        ChannelSink(frames_tx),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji głosu");

    let mut output = Vec::new();
    while output.len() < ramp.len() {
        let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja wyjścia");
        output.extend_from_slice(&frame);
    }
    live.stop();
    assert_eq!(
        &output[..ramp.len()],
        &ramp[..],
        "w rampę wstawiono ciszę albo zgubiono próbki"
    );
}

/// Źródło: pierwsza wypowiedź od razu, druga dopiero po znaku. Dzięki temu krok
/// `Sent` drugiej wypowiedzi przychodzi po błędzie wyjścia pierwszej.
struct GatedScriptSource {
    first: Vec<f32>,
    second: Vec<f32>,
    position: usize,
    gate: mpsc::Receiver<()>,
    released: bool,
    quiet: RealTimeTone,
}

impl PcmSource for GatedScriptSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let limit = max.min(1600);
        if self.position < self.first.len() {
            let end = (self.position + limit).min(self.first.len());
            let samples = self.first[self.position..end].to_vec();
            self.position = end;
            return samples;
        }
        if !self.released {
            if self.gate.try_recv().is_err() {
                // Przed znakiem wejście gra cicho, a nie milknie.
                return self.quiet.read(max);
            }
            self.released = true;
        }
        let start = self.position - self.first.len();
        if start >= self.second.len() {
            return self.quiet.read(max);
        }
        let end = (start + limit).min(self.second.len());
        let samples = self.second[start..end].to_vec();
        self.position += samples.len();
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Sprawdza komunikat błędu wyjścia w migawce i jego zniknięcie po sukcesie.
///
/// `resume_source` (opcjonalnie) zwalnia drugą wypowiedź źródła po odblokowaniu
/// wyjścia, żeby po błędzie przyszedł jeszcze jeden krok `Sent`.
fn sink_error_is_shown_and_cleared(
    mode: LiveMode,
    source: impl FnOnce() -> Result<Box<dyn PcmSource>, String> + Send + 'static,
    resume_source: Option<mpsc::Sender<()>>,
) {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        source,
        mode,
        GatedRejectSink {
            calls: 0,
            entered: entered_tx,
            release: release_rx,
        },
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    entered_rx
        .recv_timeout(DEADLINE)
        .expect("druga wysyłka zablokowana");
    // Komunikat o tokenie z tej samej migawki, która go spełniła: ostrzeżenie o ciszy
    // wejścia nie może zastąpić go między dwoma odczytami.
    let error = wait_for("komunikat o tokenie w migawce", || {
        live.snapshot()
            .error
            .filter(|error| error.contains("token"))
    });
    release_tx.send(()).expect("zwolnienie wyjścia");
    if let Some(resume) = resume_source {
        resume.send(()).expect("wznowienie źródła");
    }
    wait_until("zniknięcie błędu po udanej wysyłce", || {
        live.snapshot().error.is_none()
    });
    live.stop();

    assert!(error.contains("token"), "komunikat o tokenie: {error}");
    assert!(
        !error.contains("tajny-token"),
        "token nie może wyciec: {error}"
    );
}

#[test]
fn voice_sink_error_is_shown_as_token_message_and_cleared() {
    sink_error_is_shown_and_cleared(
        LiveMode::Voice(VoiceConfig::default()),
        || Ok(Box::new(SpeechBursts { position: 0 })),
        None,
    );
}

#[test]
fn machine_sink_error_is_shown_as_token_message_and_cleared() {
    let (resume_tx, resume_rx) = mpsc::channel();
    sink_error_is_shown_and_cleared(
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        || {
            Ok(Box::new(GatedScriptSource {
                first: utterance(),
                second: utterance(),
                position: 0,
                gate: resume_rx,
                released: false,
                quiet: RealTimeTone { rms: 0.001 },
            }))
        },
        Some(resume_tx),
    );
}

fn server_sink_config(addr: &str) -> ServerSinkConfig {
    ServerSinkConfig {
        addr: addr.to_owned(),
        path: "/live/msza.mp3".into(),
        content_type: "audio/mpeg".into(),
        mode: StreamMode::Voice,
        // Krótki limit: stop musi zmieścić się w 2 s także, gdy łączenie trwa.
        timeout: Duration::from_millis(500),
        max_reconnects: 8,
    }
}

fn read_request_headers(stream: &mut TcpStream) {
    let mut reader = BufReader::new(stream.try_clone().expect("klon gniazda"));
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
            break;
        }
    }
}

#[test]
fn stop_ends_within_two_seconds_while_server_sink_reconnects() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
    let addr = listener.local_addr().expect("adres").to_string();
    let accepted = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&accepted);
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let attempt = counter.fetch_add(1, Ordering::SeqCst);
            thread::spawn(move || {
                read_request_headers(&mut stream);
                if attempt == 0 {
                    // Pierwsze połączenie przyjęte i zerwane: sink był „live”.
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
                    let _ = stream.flush();
                }
                // Kolejne zamykane bez odpowiedzi: szybki błąd i backoff.
            });
        }
    });

    let slot = BroadcastSlot::new();
    let cancel = Arc::new(AtomicBool::new(false));
    let sink = ServerSink::new(
        server_sink_config(&addr),
        SecretString::new("token-testowy"),
        FakeEncoder::new(Arc::new(AtomicBool::new(false))),
    )
    .with_cancel(Arc::clone(&cancel));
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(usize::MAX))),
        LiveMode::Voice(VoiceConfig::default()),
        sink,
        Arc::new(AtomicBool::new(false)),
        Arc::clone(&cancel),
    )
    .expect("start transmisji do serwera");

    wait_until("ponowne łączenie po zerwaniu", || {
        accepted.load(Ordering::SeqCst) >= 2
    });

    let (done_tx, done_rx) = mpsc::channel();
    let stopper = thread::spawn(move || {
        live.stop();
        let _ = done_tx.send(());
    });
    done_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("stop nie zakończył się w 2 s podczas ponownego łączenia");
    stopper.join().expect("wątek zatrzymujący");
    assert!(!slot.is_live(), "gniazdo transmisji zwolnione");
}

#[test]
fn device_error_is_reported_and_broadcast_ends() {
    let server = Arc::new(TunnelServer::start("tok-error", 2).expect("serwer tunelu"));
    let _client = listener(&server);
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ErrorAfterSource { reads_left: 3 })),
        LiveMode::Voice(VoiceConfig::default()),
        TestTunnelSink::new(
            Arc::clone(&server),
            FakeEncoder::new(Arc::new(AtomicBool::new(false))),
        ),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    wait_until("błąd urządzenia w migawce", || {
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("odłączone"))
    });
    wait_until("zakończenie transmisji", || live.snapshot().finished);
    live.stop();
}

#[test]
fn stop_frees_the_slot_and_stops_the_encoder() {
    let server = Arc::new(TunnelServer::start("tok-stop", 2).expect("serwer tunelu"));
    let _client = listener(&server);
    let slot = BroadcastSlot::new();
    let stopped = Arc::new(AtomicBool::new(false));
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(16_000))),
        LiveMode::Voice(VoiceConfig::default()),
        TestTunnelSink::new(Arc::clone(&server), FakeEncoder::new(Arc::clone(&stopped))),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    assert!(slot.is_live());

    live.stop();
    assert!(!slot.is_live(), "gniazdo wolne po stop");
    assert!(stopped.load(Ordering::SeqCst), "enkoder zatrzymany po stop");

    // Ten sam slot przyjmuje nową transmisję.
    let again = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(16_000))),
        LiveMode::Voice(VoiceConfig::default()),
        TestTunnelSink::new(
            Arc::clone(&server),
            FakeEncoder::new(Arc::new(AtomicBool::new(false))),
        ),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("druga transmisja na tym samym slocie");
    again.stop();
}

#[test]
fn slow_engine_does_not_stop_keep_alive_silence() {
    struct GatedTts {
        entered: mpsc::Sender<()>,
        release: mpsc::Receiver<()>,
        calls: usize,
    }

    impl Tts for GatedTts {
        fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
            self.calls += 1;
            if self.calls == 1 {
                let _ = self.entered.send(());
                let _ = self.release.recv();
            }
            Ok(tone(0.2, 1600))
        }
    }

    let server = Arc::new(TunnelServer::start("tok-slow", 2).expect("serwer tunelu"));
    let mut client = listener(&server);
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptedSource::new(utterance()))),
        LiveMode::Machine {
            engines: Engines {
                mode: Mode::Local,
                stt: Box::new(FakeStt),
                translator: Box::new(FakeTranslator),
                tts: Box::new(GatedTts {
                    entered: entered_tx,
                    release: release_rx,
                    calls: 0,
                }),
            },
            languages: languages(),
            streaming: None,
        },
        TestTunnelSink::new(
            Arc::clone(&server),
            FakeEncoder::new(Arc::new(AtomicBool::new(false))),
        ),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    entered_rx.recv_timeout(DEADLINE).expect("TTS zablokowany");
    // TTS nadal zablokowany, a cisza keep-alive płynie do słuchacza.
    let first = read_chunk(&mut client);
    let second = read_chunk(&mut client);
    assert!(!first.is_empty() && !second.is_empty());
    release_tx.send(()).expect("zwolnienie TTS");
    live.stop();
}

#[test]
fn stop_with_blocked_engine_returns_within_two_seconds_and_discards_result() {
    struct GatedStt {
        entered: mpsc::Sender<()>,
        release: mpsc::Receiver<()>,
        seen: mpsc::Sender<()>,
    }

    impl Stt for GatedStt {
        fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
            let _ = self.entered.send(());
            let _ = self.release.recv();
            let _ = self.seen.send(());
            Ok("Ave Maria".into())
        }
    }

    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (seen_tx, seen_rx) = mpsc::channel();
    let (frames_tx, frames_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptedSource::new(utterance()))),
        LiveMode::Machine {
            engines: Engines {
                mode: Mode::Local,
                stt: Box::new(GatedStt {
                    entered: entered_tx,
                    release: release_rx,
                    seen: seen_tx,
                }),
                translator: Box::new(FakeTranslator),
                tts: Box::new(FakeTts),
            },
            languages: languages(),
            streaming: None,
        },
        ChannelSink(frames_tx),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    entered_rx
        .recv_timeout(DEADLINE)
        .expect("silnik STT zablokowany");

    let (done_tx, done_rx) = mpsc::channel();
    let stopper = thread::spawn(move || {
        live.stop();
        let _ = done_tx.send(());
    });
    done_rx
        .recv_timeout(Duration::from_secs(2))
        .expect("stop musi wrócić w 2 s mimo zablokowanego silnika");
    stopper.join().expect("wątek stop");
    assert!(!slot.is_live(), "gniazdo zwolnione");

    release_tx.send(()).expect("zwolnienie STT");
    seen_rx.recv_timeout(DEADLINE).expect("STT wrócił");
    // Cisza keep-alive płynie, dopóki silnik blokuje, więc sprawdzamy próbki: ton TTS
    // z wyniku spóźnionego silnika nie może trafić do wyjścia. `stop` domyka wyjście
    // przed powrotem, więc po zbuforowanych ramkach ciszy kanał musi się rozłączyć.
    // Łączny limit: ramki keep-alive nie mogą wiecznie przedłużać tej pętli.
    let drain_until = Instant::now() + DEADLINE;
    loop {
        let left = drain_until.saturating_duration_since(Instant::now());
        match frames_rx.recv_timeout(left) {
            Ok(frame) => assert!(
                frame.iter().all(|sample| *sample == 0.0),
                "wynik spóźnionego silnika nie trafia do wyjścia"
            ),
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => panic!("wyjście żyje po stop"),
        }
    }
}

#[test]
fn real_ffmpeg_encoder_produces_mp3_frames() {
    if std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_err()
    {
        println!("pomijam: ffmpeg nie jest w PATH");
        return;
    }
    let server = Arc::new(TunnelServer::start("tok-ffmpeg", 2).expect("serwer tunelu"));
    let mut client = listener(&server);
    // Start procesu ffmpeg pod obciążeniem bywa wolniejszy niż limit strumienia.
    client
        .set_read_timeout(Some(Duration::from_secs(20)))
        .expect("limit czasu odczytu");
    let slot = BroadcastSlot::new();
    let encoder = SidecarMp3Encoder::new(Mp3SidecarConfig::new(
        PathBuf::from("ffmpeg"),
        EncoderKind::Ffmpeg,
    ));
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(16_000 * 3))),
        LiveMode::Voice(VoiceConfig::default()),
        TestTunnelSink::new(Arc::clone(&server), encoder),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji z ffmpeg");

    let chunk = read_chunk(&mut client);
    assert!(
        chunk.starts_with(b"ID3") || (chunk[0] == 0xFF && chunk[1] & 0xE0 == 0xE0),
        "pierwsze bajty nie są ramką MP3 ani ID3: {:?}",
        &chunk[..chunk.len().min(4)]
    );
    live.stop();
}

// ---------------------------------------------------------------------------
// Ostrzeżenia i błędy transmisji (issue #661, poprawki po przeglądzie)
// ---------------------------------------------------------------------------

/// Usypiacz testowy: krótka przerwa zamiast pełnego backoffu.
struct ShortSleeper(Duration);

impl Sleeper for ShortSleeper {
    fn sleep(&mut self, _duration: Duration) {
        thread::sleep(self.0);
    }
}

/// Atrapa serwera Icecasta: pierwsze połączenie działa, kolejne zależą od flag.
struct FakeIcecast {
    addr: String,
    /// Kolejne połączenia odpowiadają 200; inaczej zamykają gniazdo bez odpowiedzi.
    healthy: Arc<AtomicBool>,
    /// Zerwanie pierwszego (działającego) połączenia.
    break_first: Arc<AtomicBool>,
    /// Bajty odebrane od źródła.
    received: Arc<AtomicUsize>,
}

impl FakeIcecast {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("port lokalny");
        let addr = listener.local_addr().expect("adres").to_string();
        let healthy = Arc::new(AtomicBool::new(false));
        let break_first = Arc::new(AtomicBool::new(false));
        let received = Arc::new(AtomicUsize::new(0));
        let (healthy_in, break_in, received_in) = (
            Arc::clone(&healthy),
            Arc::clone(&break_first),
            Arc::clone(&received),
        );
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { break };
                let healthy = Arc::clone(&healthy_in);
                let break_first = Arc::clone(&break_in);
                let received = Arc::clone(&received_in);
                thread::spawn(move || {
                    let mut writer = stream.try_clone().expect("klon gniazda");
                    let mut reader = BufReader::new(stream);
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                            break;
                        }
                    }
                    let first = received.load(Ordering::SeqCst) == 0;
                    if first || healthy.load(Ordering::SeqCst) {
                        writer
                            .write_all(b"HTTP/1.1 200 OK\r\n\r\n")
                            .expect("odpowiedź");
                        writer.flush().expect("flush");
                        let mut buf = [0u8; 4096];
                        loop {
                            if first && break_first.load(Ordering::SeqCst) {
                                return; // drop = zerwanie połączenia
                            }
                            match reader.read(&mut buf) {
                                Ok(0) | Err(_) => return,
                                Ok(count) => {
                                    received.fetch_add(count, Ordering::SeqCst);
                                }
                            }
                        }
                    }
                    // Zamknięcie bez odpowiedzi = nieudane połączenie.
                });
            }
        });
        Self {
            addr,
            healthy,
            break_first,
            received,
        }
    }
}

fn server_sink(
    addr: &str,
    max_reconnects: usize,
    sleeper: Option<Duration>,
) -> ServerSink<FakeEncoder> {
    let sink = ServerSink::new(
        ServerSinkConfig {
            addr: addr.to_owned(),
            path: "/live/msza.mp3".into(),
            content_type: "audio/mpeg".into(),
            mode: StreamMode::Voice,
            timeout: Duration::from_millis(300),
            max_reconnects,
        },
        SecretString::new("token-testowy"),
        FakeEncoder::new(Arc::new(AtomicBool::new(false))),
    );
    match sleeper {
        Some(delay) => sink.with_sleeper(ShortSleeper(delay)),
        None => sink,
    }
}

#[test]
fn lost_server_shows_a_warning_that_clears_after_a_successful_send() {
    let server = FakeIcecast::start();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(usize::MAX))),
        LiveMode::Voice(VoiceConfig::default()),
        // Bez flagi anulowania: test sprawdza samo ostrzeżenie, nie stop.
        server_sink(&server.addr, 100, Some(Duration::from_millis(50))),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji do serwera");
    wait_until("pierwsze bajty u serwera", || {
        server.received.load(Ordering::SeqCst) > 0
    });
    // Serwer znika: kolejne wysyłki ponawiają połączenie.
    server.break_first.store(true, Ordering::SeqCst);
    wait_until("ostrzeżenie o zerwanym połączeniu", || {
        live.snapshot().error.as_deref()
            == Some("Brak połączenia z serwerem, próbuję połączyć ponownie.")
    });
    // Serwer wraca: pierwsza udana wysyłka zdejmuje ostrzeżenie.
    server.healthy.store(true, Ordering::SeqCst);
    wait_until("zdjęcie ostrzeżenia po udanej wysyłce", || {
        live.snapshot().error.is_none()
    });
    live.stop();
}

#[test]
fn device_loss_stops_server_retries_and_broadcast_finishes_within_two_seconds() {
    /// Źródło: ciągły ton; utratę urządzenia zgłasza, gdy test ustawi `lost`.
    struct DeviceLossSource {
        lost: Arc<AtomicBool>,
    }

    impl PcmSource for DeviceLossSource {
        fn read(&mut self, max: usize) -> Vec<f32> {
            tone(0.3, max.min(1600))
        }

        fn error(&self) -> Option<String> {
            self.lost
                .load(Ordering::SeqCst)
                .then(|| "Urządzenie audio zostało odłączone.".to_string())
        }
    }

    let server = FakeIcecast::start();
    let slot = BroadcastSlot::new();
    let cancel = Arc::new(AtomicBool::new(false));
    let sink = server_sink(&server.addr, 8, None).with_cancel(Arc::clone(&cancel));
    // Utrata urządzenia zależy od testu, nie od zegara: zegar mógłby ją zgłosić,
    // zanim połączenie z serwerem wyśle pierwsze bajty (pod obciążeniem).
    let device_lost = Arc::new(AtomicBool::new(false));
    let source_lost = Arc::clone(&device_lost);
    let live = LiveBroadcast::start(
        &slot,
        move || Ok(Box::new(DeviceLossSource { lost: source_lost }) as Box<dyn PcmSource>),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        sink,
        Arc::new(AtomicBool::new(false)),
        Arc::clone(&cancel),
    )
    .expect("start transmisji do serwera");
    wait_until("pierwsze bajty u serwera", || {
        server.received.load(Ordering::SeqCst) > 0
    });
    server.break_first.store(true, Ordering::SeqCst);
    device_lost.store(true, Ordering::SeqCst);
    wait_until("błąd urządzenia", || {
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("odłączone"))
    });
    let began = Instant::now();
    wait_until("zakończenie transmisji", || live.snapshot().finished);
    assert!(
        began.elapsed() < Duration::from_secs(2),
        "zakończenie zajęło {:?}",
        began.elapsed()
    );
    live.stop();
}

struct PanicTranslator;

impl Translator for PanicTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        panic!("test: panika tłumacza")
    }
}

#[test]
fn aborted_pipeline_ends_the_broadcast_closes_the_source_and_keeps_the_error() {
    /// Źródło skryptowe, które sygnalizuje zamknięcie przy `Drop`.
    struct ClosingSource {
        inner: ScriptedSource,
        closed: mpsc::Sender<()>,
    }

    impl PcmSource for ClosingSource {
        fn read(&mut self, max: usize) -> Vec<f32> {
            self.inner.read(max)
        }

        fn error(&self) -> Option<String> {
            self.inner.error()
        }
    }

    impl Drop for ClosingSource {
        fn drop(&mut self) {
            let _ = self.closed.send(());
        }
    }

    let (closed_tx, closed_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        move || {
            Ok(Box::new(ClosingSource {
                inner: ScriptedSource::new(utterance()),
                closed: closed_tx,
            }) as Box<dyn PcmSource>)
        },
        LiveMode::Machine {
            engines: Engines {
                mode: Mode::Local,
                stt: Box::new(FakeStt),
                translator: Box::new(PanicTranslator),
                tts: Box::new(FakeTts),
            },
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    wait_until("błąd przerwania potoku", || {
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("przerwany"))
    });
    wait_until("zakończenie transmisji", || live.snapshot().finished);
    closed_rx.recv_timeout(DEADLINE).expect("źródło zamknięte");
    assert!(
        live.snapshot().error.is_some(),
        "błąd przerwania zostaje po zakończeniu"
    );
    live.stop();
}

#[test]
fn silent_source_shows_a_warning_after_two_seconds_and_clears_with_samples() {
    /// Źródło: jedna sekunda tonu, potem cisza; po `resumed` znowu ton.
    struct BurstThenTone {
        burst: Vec<f32>,
        position: usize,
        resumed: Arc<AtomicBool>,
    }

    impl PcmSource for BurstThenTone {
        fn read(&mut self, max: usize) -> Vec<f32> {
            if self.position < self.burst.len() {
                let end = (self.position + max.min(1600)).min(self.burst.len());
                let samples = self.burst[self.position..end].to_vec();
                self.position = end;
                return samples;
            }
            if self.resumed.load(Ordering::SeqCst) {
                return tone(0.3, max.min(1600));
            }
            Vec::new()
        }

        fn error(&self) -> Option<String> {
            None
        }
    }

    for mode in ["voice", "machine"] {
        let resumed = Arc::new(AtomicBool::new(false));
        let source_resumed = Arc::clone(&resumed);
        let (frames_tx, _frames_rx) = mpsc::channel();
        let slot = BroadcastSlot::new();
        let live_mode = match mode {
            "voice" => LiveMode::Voice(VoiceConfig::default()),
            _ => LiveMode::Machine {
                engines: fake_engines(),
                languages: languages(),
                streaming: None,
            },
        };
        let live = LiveBroadcast::start(
            &slot,
            move || {
                Ok(Box::new(BurstThenTone {
                    burst: tone(0.3, SAMPLE_RATE as usize),
                    position: 0,
                    resumed: source_resumed,
                }) as Box<dyn PcmSource>)
            },
            live_mode,
            ChannelSink(frames_tx),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        )
        .expect("start transmisji");
        wait_until("poziom z pierwszej porcji", || {
            live.snapshot().input_rms > 0.0
        });
        // Ostrzeżenie i poziom z tej samej migawki: po ciszy poziom jest zerowy.
        let silent = wait_for("ostrzeżenie o milczącym wejściu", || {
            let snapshot = live.snapshot();
            (snapshot.error.as_deref()
                == Some("Mikrofon nie przekazuje dźwięku. Sprawdź podłączenie."))
            .then_some(snapshot)
        });
        assert_eq!(silent.input_rms, 0.0, "{mode}: poziom wyzerowany po ciszy");
        resumed.store(true, Ordering::SeqCst);
        wait_until("zdjęcie ostrzeżenia po próbkach", || {
            live.snapshot().error.is_none()
        });
        wait_until("poziom wraca", || live.snapshot().input_rms > 0.0);
        live.stop();
    }
}

/// Tłumacz zawodzący trzy razy, potem działający. Czwarte tłumaczenie czeka
/// (z limitem) na znak testu, że ostrzeżenie o silniku jest widoczne: inaczej
/// udana wypowiedź mogła zdjąć błąd, zanim test go odczytał.
struct FlakyTranslator {
    calls: Arc<AtomicUsize>,
    warning_seen: mpsc::Receiver<()>,
}

impl Translator for FlakyTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        if self.calls.fetch_add(1, Ordering::SeqCst) < 3 {
            return Err(EngineError::Failed("test".into()));
        }
        // Limit zamiast wiecznego czekania: przy błędzie testu wątek wróci.
        let _ = self.warning_seen.recv_timeout(DEADLINE);
        Ok("Zdrowaś Mario".into())
    }
}

#[test]
fn engine_error_clears_after_a_later_successful_utterance() {
    let calls = Arc::new(AtomicUsize::new(0));
    let mut script = Vec::new();
    for _ in 0..4 {
        script.extend(utterance());
    }
    // Po wypowiedziach cichy ton w czasie rzeczywistym: wejście nie milknie, więc
    // ostrzeżenie o ciszy nie przesłoni zdjętego błędu silnika.
    let (warning_tx, warning_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        move || Ok(Box::new(ScriptThenQuiet::new(script))),
        LiveMode::Machine {
            engines: Engines {
                mode: Mode::Local,
                stt: Box::new(FakeStt),
                translator: Box::new(FlakyTranslator {
                    calls: Arc::clone(&calls),
                    warning_seen: warning_rx,
                }),
                tts: Box::new(FakeTts),
            },
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    wait_until("ostrzeżenie o silniku", || {
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("wielokrotnie"))
    });
    // Ostrzeżenie odczytane: czwarta wypowiedź może teraz zdjąć błąd. Tekst i brak
    // błędu z jednej migawki: ukończona wypowiedź dowodzi, że silniki działają.
    warning_tx.send(()).expect("potwierdzenie ostrzeżenia");
    wait_for("zdjęcie błędu silnika po udanej wypowiedzi", || {
        let snapshot = live.snapshot();
        (snapshot.last_text.as_deref() == Some("Ave Maria") && snapshot.error.is_none())
            .then_some(())
    });
    live.stop();
}

/// Wyjście liczące udane wysyłki.
struct CountingSink(Arc<AtomicUsize>);

impl Sink for CountingSink {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

/// Tłumacz zawsze zawodzący: po trzech porażkach pojawia się błąd silnika.
struct AlwaysFailingTranslator;

impl Translator for AlwaysFailingTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        Err(EngineError::Failed("test".into()))
    }
}

#[test]
fn a_bare_output_send_does_not_clear_the_engine_error() {
    let sends = Arc::new(AtomicUsize::new(0));
    let mut script = Vec::new();
    for _ in 0..3 {
        script.extend(utterance());
    }
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        move || Ok(Box::new(ScriptedSource::new(script))),
        LiveMode::Machine {
            engines: Engines {
                mode: Mode::Local,
                stt: Box::new(FakeStt),
                translator: Box::new(AlwaysFailingTranslator),
                tts: Box::new(FakeTts),
            },
            languages: languages(),
            streaming: None,
        },
        CountingSink(Arc::clone(&sends)),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    wait_until("ostrzeżenie o silniku", || {
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("wielokrotnie"))
    });
    let before = sends.load(Ordering::SeqCst);
    wait_until("późniejsza wysyłka keep-alive", || {
        sends.load(Ordering::SeqCst) > before
    });
    assert!(
        live.snapshot()
            .error
            .as_deref()
            .is_some_and(|error| error.contains("wielokrotnie")),
        "zwykła wysyłka nie może zdjąć błędu silnika: {:?}",
        live.snapshot().error
    );
    live.stop();
}

/// Wyjście: jedna porcja nieudana, następna czeka na zwolnienie i kończy się sukcesem.
struct FailThenGateSink {
    fail_next: Arc<AtomicBool>,
    gated: bool,
    failed: mpsc::Sender<()>,
    recovering: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
}

impl Sink for FailThenGateSink {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        if self.fail_next.swap(false, Ordering::SeqCst) {
            self.gated = true;
            let _ = self.failed.send(());
            return Err(SinkError::Io("symulowany błąd".into()));
        }
        if self.gated {
            self.gated = false;
            let _ = self.recovering.send(());
            let _ = self.release.recv();
        }
        Ok(())
    }
}

#[test]
fn keep_alive_success_clears_the_output_error() {
    let fail_next = Arc::new(AtomicBool::new(false));
    let (failed_tx, failed_rx) = mpsc::channel();
    let (recovering_tx, recovering_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptThenQuiet::new(utterance()))),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        FailThenGateSink {
            fail_next: Arc::clone(&fail_next),
            gated: false,
            failed: failed_tx,
            recovering: recovering_tx,
            release: release_rx,
        },
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    // Po ostatniej wypowiedzi płynie już tylko cisza keep-alive.
    wait_until("wysłana wypowiedź", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    fail_next.store(true, Ordering::SeqCst);
    failed_rx.recv_timeout(DEADLINE).expect("nieudana wysyłka");
    // Następna wysyłka (keep-alive) czeka w wyjściu: błąd nie może zniknąć sam.
    recovering_rx
        .recv_timeout(DEADLINE)
        .expect("kolejna wysyłka keep-alive");
    assert!(
        live.snapshot().error.is_some(),
        "błąd wyjścia jest widoczny w migawce"
    );
    release_tx.send(()).expect("zwolnienie wysyłki");
    wait_until("zdjęcie błędu po udanej wysyłce", || {
        live.snapshot().error.is_none()
    });
    live.stop();
}

// ---------------------------------------------------------------------------
// Rozpoznawanie strumieniowe (ADR-0123, #671)
// ---------------------------------------------------------------------------

/// Ostrzeżenie migawki po przejściu na rozpoznawanie fragmentami.
const STREAMING_WARNING: &str =
    "Rozpoznawanie na żywo niedostępne. Działa rozpoznawanie fragmentami.";

/// Atrapa strumieniowego rozpoznawania: zdarzenia podaje test, wywołania są liczone.
struct FakeStreaming {
    events: mpsc::Receiver<TranscriptEvent>,
    /// Potwierdzenie każdego odebranego zdarzenia: test wie, że pętla je przetworzyła.
    seen: mpsc::Sender<()>,
    pushed: Arc<AtomicUsize>,
    discarded: Arc<AtomicUsize>,
    ended: Arc<AtomicUsize>,
    log: Arc<Mutex<StreamLog>>,
    stopped: Arc<AtomicBool>,
    lost_ms: Arc<AtomicUsize>,
}

/// Dźwięk oddany do strumienia i miejsca (w próbkach), w których wypadł koniec wypowiedzi.
#[derive(Default)]
struct StreamLog {
    audio: Vec<f32>,
    ends: Vec<usize>,
}

impl StreamingStt for FakeStreaming {
    fn push(&mut self, pcm: &[f32]) {
        self.log.lock().unwrap().audio.extend_from_slice(pcm);
        self.pushed.fetch_add(pcm.len(), Ordering::SeqCst);
    }

    fn poll(&mut self) -> Vec<TranscriptEvent> {
        let events: Vec<TranscriptEvent> = self.events.try_iter().collect();
        for _ in &events {
            let _ = self.seen.send(());
        }
        events
    }

    fn stop(&mut self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    fn discard_pending(&mut self) {
        self.discarded.fetch_add(1, Ordering::SeqCst);
    }

    fn end_utterance(&mut self) {
        let mut log = self.log.lock().unwrap();
        let position = log.audio.len();
        log.ends.push(position);
        self.ended.fetch_add(1, Ordering::SeqCst);
    }

    fn lost_ms(&self) -> u64 {
        self.lost_ms.load(Ordering::SeqCst) as u64
    }
}

/// Uchwyty atrapy: klient trafia do transmisji, a test wstrzykuje zdarzenia i czyta liczniki.
struct StreamingKit {
    streaming: Option<FakeStreaming>,
    events: mpsc::Sender<TranscriptEvent>,
    seen: mpsc::Receiver<()>,
    pushed: Arc<AtomicUsize>,
    discarded: Arc<AtomicUsize>,
    ended: Arc<AtomicUsize>,
    log: Arc<Mutex<StreamLog>>,
    stopped: Arc<AtomicBool>,
    lost_ms: Arc<AtomicUsize>,
}

impl StreamingKit {
    fn new() -> Self {
        let (events, receiver) = mpsc::channel();
        let (seen, acked) = mpsc::channel();
        let pushed = Arc::new(AtomicUsize::new(0));
        let discarded = Arc::new(AtomicUsize::new(0));
        let ended = Arc::new(AtomicUsize::new(0));
        let log = Arc::new(Mutex::new(StreamLog::default()));
        let stopped = Arc::new(AtomicBool::new(false));
        let lost_ms = Arc::new(AtomicUsize::new(0));
        Self {
            streaming: Some(FakeStreaming {
                events: receiver,
                seen,
                pushed: Arc::clone(&pushed),
                discarded: Arc::clone(&discarded),
                ended: Arc::clone(&ended),
                log: Arc::clone(&log),
                stopped: Arc::clone(&stopped),
                lost_ms: Arc::clone(&lost_ms),
            }),
            events,
            seen: acked,
            pushed,
            discarded,
            ended,
            log,
            stopped,
            lost_ms,
        }
    }

    /// Klient do wstawienia w [`LiveMode::Machine`].
    fn take(&mut self) -> Option<StreamingFactory> {
        let streaming = self.streaming.take()?;
        Some(Box::new(move || {
            Box::new(streaming) as Box<dyn StreamingStt>
        }))
    }

    /// Wysyła zdarzenie i czeka, aż pętla transmisji je odbierze (bez zegara).
    fn deliver(&self, event: TranscriptEvent) {
        self.events.send(event).expect("zdarzenie strumienia");
        self.seen
            .recv_timeout(DEADLINE)
            .expect("pętla odebrała zdarzenie");
    }
}

/// STT liczący wywołania: dowód, że segment nie poszedł do silnika.
struct CountingStt(Arc<AtomicUsize>);

impl Stt for CountingStt {
    fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok("Ave Maria".into())
    }
}

/// Tłumacz liczący wywołania: dowód, że tekst doszedł (albo nie) do tłumaczenia.
struct CountingTranslator(Arc<AtomicUsize>);

impl Translator for CountingTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok("Zdrowaś Mario".into())
    }
}

/// Źródło sterowane bramką testu: najpierw `first`, potem porcje z kanału, potem pustka.
struct GatedSource {
    pending: Vec<f32>,
    position: usize,
    gate: mpsc::Receiver<Vec<f32>>,
}

impl PcmSource for GatedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        if self.position >= self.pending.len() {
            match self.gate.try_recv() {
                Ok(more) => {
                    self.pending = more;
                    self.position = 0;
                }
                Err(_) => return Vec::new(),
            }
        }
        let end = (self.position + max.min(1600)).min(self.pending.len());
        let samples = self.pending[self.position..end].to_vec();
        self.position = end;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Finał strumienia idzie tą samą drogą co wynik STT: tłumaczenie i mowa na wyjściu.
/// Mutacja: zignorowanie `Final` w pętli transmisji zostawia migawkę bez tekstu.
#[test]
fn streaming_final_is_translated_and_spoken() {
    let mut kit = StreamingKit::new();
    let (frames_tx, frames_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource)),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: kit.take(),
        },
        ChannelSink(frames_tx),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    kit.deliver(TranscriptEvent::Interim("Ave".into()));
    kit.deliver(TranscriptEvent::Final("Ave Maria".into()));
    wait_until("tekst finału w migawce", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    assert_eq!(
        live.snapshot().last_translation.as_deref(),
        Some("Zdrowaś Mario")
    );
    let frame = frames_rx.recv_timeout(DEADLINE).expect("porcja mowy");
    assert!(!frame.is_empty(), "mowa finału dotarła do wyjścia");
    live.stop();
}

/// Mowa, która wypadła z bufora klienta, trafia do licznika pominiętych porcji okna.
#[test]
fn speech_lost_by_the_streaming_client_is_shown_as_dropped_portions() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource)),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    assert_eq!(live.snapshot().dropped, 0);
    kit.lost_ms.store(3_650, Ordering::SeqCst);
    wait_until("37 pominiętych porcji", || live.snapshot().dropped == 37);
    live.stop();
}

/// Gdy strumień działa, segmenty VAD nie idą do silnika STT.
/// Mutacja: `push_segment` także przy działającym strumieniu podnosi licznik STT.
#[test]
fn stt_engine_is_not_called_while_streaming_works() {
    let mut kit = StreamingKit::new();
    let stt_calls = Arc::new(AtomicUsize::new(0));
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptedSource::new(utterance()))),
        LiveMode::Machine {
            engines: engines_with(CountingStt(Arc::clone(&stt_calls)), FakeTranslator, FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    // Całe wejście przeszło przez strumień, więc VAD zdążył oddać segment.
    wait_until("całe wejście w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= utterance().len()
    });
    kit.deliver(TranscriptEvent::Final("Ave Maria".into()));
    wait_until("tekst finału", || live.snapshot().last_text.is_some());
    assert_eq!(
        stt_calls.load(Ordering::SeqCst),
        0,
        "STT nie może być wołane, gdy strumień działa"
    );
    live.stop();
}

/// Ciągła mowa bez pauz jest cięta także w strumieniu (ADR-0121 pkt 7: najwyżej 5 s), bo
/// usługa sama kończy wypowiedź dopiero po dłuższej ciszy.
/// Mutacja: brak `end_utterance` po segmencie z VAD zostawia licznik na zerze.
#[test]
fn continuous_speech_ends_streaming_utterances_at_vad_segments() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ToneSource::new(12 * SAMPLE_RATE as usize))),
        LiveMode::Machine {
            engines: online(fake_engines()),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    wait_until("dwa cięcia w 12 s ciągłej mowy", || {
        kit.ended.load(Ordering::SeqCst) == 2
    });
    live.stop();
}

/// Halucynacja z strumienia nie trafia do tłumaczenia (filtr transkryptu).
/// Mutacja: pominięcie filtra w ścieżce strumienia daje dwa wywołania MT.
#[test]
fn streaming_hallucination_is_filtered() {
    let mut kit = StreamingKit::new();
    let mt_calls = Arc::new(AtomicUsize::new(0));
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource)),
        LiveMode::Machine {
            engines: engines_with(FakeStt, CountingTranslator(Arc::clone(&mt_calls)), FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    kit.deliver(TranscriptEvent::Final("Dziękuję za uwagę.".into()));
    kit.deliver(TranscriptEvent::Final("Ave Maria".into()));
    wait_until("tekst drugiego finału", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    assert_eq!(
        mt_calls.load(Ordering::SeqCst),
        1,
        "halucynacja nie może dojść do tłumaczenia"
    );
    live.stop();
}

/// Milczące źródło liczące odczyty: pozwala doczekać końca rundy pętli transmisji.
struct CountingSilentSource(Arc<AtomicUsize>);

impl PcmSource for CountingSilentSource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Wysyła zdarzenie i czeka, aż pętla je przetworzy: następny odczyt źródła
/// przypada już po obsłudze zdarzenia z poprzedniej rundy.
fn deliver_and_settle(kit: &StreamingKit, reads: &AtomicUsize, event: TranscriptEvent) {
    kit.deliver(event);
    let after = reads.load(Ordering::SeqCst);
    wait_until("koniec rundy po zdarzeniu", || {
        reads.load(Ordering::SeqCst) > after
    });
}

/// Pauza wycofuje tekst sprzed niej: epoka wypowiedzi to epoka pierwszego Interim,
/// a bez Interim epoka finału; finał w pauzie też odpada.
/// Mutacja: epoka z chwili finału zamiast pierwszego Interim przepuszcza „Ave Maria";
/// zignorowanie flagi pauzy przepuszcza „Będąc".
#[test]
fn pause_between_interim_and_final_drops_the_text() {
    let mut kit = StreamingKit::new();
    let mt_calls = Arc::new(AtomicUsize::new(0));
    let reads = Arc::new(AtomicUsize::new(0));
    let source_reads = Arc::clone(&reads);
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        move || Ok(Box::new(CountingSilentSource(source_reads)) as Box<dyn PcmSource>),
        LiveMode::Machine {
            engines: engines_with(FakeStt, CountingTranslator(Arc::clone(&mt_calls)), FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    deliver_and_settle(&kit, &reads, TranscriptEvent::Interim("Ave".into()));
    live.set_paused(true);
    live.set_paused(false);
    // Epoka pierwszego Interim (0) różni się od bieżącej (1): tekst sprzed pauzy odpada.
    deliver_and_settle(&kit, &reads, TranscriptEvent::Final("Ave Maria".into()));
    live.set_paused(true);
    // Bez Interim epoka finału jest bieżąca, ale pauza trwa: też odpada.
    deliver_and_settle(&kit, &reads, TranscriptEvent::Final("Będąc".into()));
    live.set_paused(false);
    time_of_first_text();
    deliver_and_settle(&kit, &reads, TranscriptEvent::Final("Amen".into()));
    wait_until("tekst po pauzie", || {
        live.snapshot().last_text.as_deref() == Some("Amen")
    });
    assert_eq!(
        mt_calls.load(Ordering::SeqCst),
        1,
        "tylko tekst po pauzie idzie do tłumaczenia"
    );
    live.stop();
}

/// `Unavailable`: zachowane segmenty idą do STT, ostrzeżenie jest w migawce,
/// a klient zapomina zbuforowany dźwięk (raz).
/// Mutacja: porzucenie zachowanych segmentów nie daje tekstu; brak `discard_pending` daje 0.
#[test]
fn unavailable_falls_back_to_segments_and_discards_pending_audio_once() {
    let mut kit = StreamingKit::new();
    let stt_calls = Arc::new(AtomicUsize::new(0));
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(ScriptedSource::new(utterance()))),
        LiveMode::Machine {
            engines: engines_with(CountingStt(Arc::clone(&stt_calls)), FakeTranslator, FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    wait_until("całe wejście w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= utterance().len()
    });
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("tekst z zachowanego segmentu", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    assert_eq!(
        stt_calls.load(Ordering::SeqCst),
        1,
        "zachowany segment idzie do STT"
    );
    assert_eq!(
        kit.discarded.load(Ordering::SeqCst),
        1,
        "discard_pending wołane raz na przejście"
    );
    // Udana wypowiedź zdejmuje błąd silnika, a ostrzeżenie o strumieniu zostaje.
    wait_until("ostrzeżenie o strumieniu w migawce", || {
        live.snapshot().error.as_deref()
            == Some(format!("{STREAMING_WARNING} Powód: przekroczony czas").as_str())
    });
    live.stop();
}

/// `Connected` wraca do strumienia: ostrzeżenie znika, otwarty segment kończy
/// ścieżka segmentów, a późniejsze segmenty już nie idą do STT.
/// Mutacja: brak `flush` przy Connected zostawia 0 wywołań STT; dalsze segmenty
/// do STT dają 2 wywołania.
#[test]
fn connected_returns_to_streaming_and_finishes_the_open_segment_once() {
    let mut kit = StreamingKit::new();
    let stt_calls = Arc::new(AtomicUsize::new(0));
    let (gate_tx, gate_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        move || {
            Ok(Box::new(GatedSource {
                pending: tone(0.08, SAMPLE_RATE as usize),
                position: 0,
                gate: gate_rx,
            }) as Box<dyn PcmSource>)
        },
        LiveMode::Machine {
            engines: engines_with(CountingStt(Arc::clone(&stt_calls)), FakeTranslator, FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    wait_until("pierwsze próbki w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= SAMPLE_RATE as usize
    });
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    kit.deliver(TranscriptEvent::Connected);
    // Otwarty segment (ciągła mowa) kończy flush przy Connected.
    wait_until("segment po Connected w STT", || {
        stt_calls.load(Ordering::SeqCst) == 1
    });
    // Dalsza mowa i cisza domykająca: nowy segment zostaje w zapasie, nie w STT.
    gate_tx
        .send(tone(0.08, SAMPLE_RATE as usize / 2))
        .expect("mowa");
    gate_tx
        .send(vec![0.001; SAMPLE_RATE as usize])
        .expect("cisza domykająca segment");
    kit.deliver(TranscriptEvent::Final("Ave Maria".into()));
    wait_until("tekst finału", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    assert_eq!(
        stt_calls.load(Ordering::SeqCst),
        1,
        "po Connected segmenty nie idą do STT"
    );
    assert_ne!(
        live.snapshot().error.as_deref(),
        Some(STREAMING_WARNING),
        "ostrzeżenie zdjęte po Connected"
    );
    live.stop();
}

/// Odrzucony klucz: tekst błędu z `Unavailable` jest w migawce jako błąd silnika.
/// Mutacja: sama atrapa ostrzeżenia zamiast błędu silnika chowa tekst o kluczu.
#[test]
fn rejected_key_error_is_shown_in_the_snapshot() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource)),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    kit.deliver(TranscriptEvent::Unavailable(EngineError::Unavailable(
        "Gemini odrzuciło klucz API. Sprawdź klucz w ustawieniach nadawcy.".into(),
    )));
    let error = wait_for("błąd klucza w migawce", || {
        live.snapshot()
            .error
            .filter(|error| error.contains("klucz"))
    });
    assert!(
        !error.contains("KLUCZ-TESTOWY"),
        "klucz nie może wyciec: {error}"
    );
    live.stop();
}

/// STT zapisujące długości segmentów: test wie, które wypowiedzi doszły i w jakiej kolejności.
struct LengthStt(Arc<Mutex<Vec<usize>>>);

impl Stt for LengthStt {
    fn transcribe(&mut self, pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        self.0.lock().expect("długości").push(pcm.len());
        Ok("Ave Maria".into())
    }
}

/// Bez strumienia tryb online tnie jak lokalny (ADR-0164): 7 s mowy to jedna wypowiedź.
/// Ze strumieniem limit zostaje krótszy (`continuous_speech_ends_streaming_utterances_…`).
#[test]
fn online_mode_without_streaming_keeps_a_seven_second_sentence_whole() {
    let lengths = Arc::new(Mutex::new(Vec::new()));
    let slot = BroadcastSlot::new();
    let script = speech(7);
    let live = LiveBroadcast::start(
        &slot,
        move || Ok(Box::new(ScriptedSource::new(script))),
        LiveMode::Machine {
            engines: online(engines_with(
                LengthStt(Arc::clone(&lengths)),
                FakeTranslator,
                FakeTts,
            )),
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    let first = wait_for("pierwsza wypowiedź", || {
        lengths.lock().expect("długości").first().copied()
    });
    live.stop();
    assert!(first >= 7 * SAMPLE_RATE as usize, "ucięta: {first} próbek");
}

/// Mowa o podanej długości i cisza, po której VAD zamyka segment.
fn speech(seconds: usize) -> Vec<f32> {
    let mut samples = tone(0.08, seconds * SAMPLE_RATE as usize);
    samples.extend(tone(0.001, (1.2 * SAMPLE_RATE as f32) as usize));
    samples
}

/// Transmisja, bramka mikrofonu i długości segmentów, które doszły do STT.
type GatedBroadcast = (
    LiveBroadcast,
    mpsc::Sender<Vec<f32>>,
    Arc<Mutex<Vec<usize>>>,
);

/// Transmisja ze strumieniem i mikrofonem sterowanym przez test.
fn start_gated(slot: &BroadcastSlot, kit: &mut StreamingKit, first: Vec<f32>) -> GatedBroadcast {
    let (gate_tx, gate_rx) = mpsc::channel();
    let lengths = Arc::new(Mutex::new(Vec::new()));
    let live = LiveBroadcast::start(
        slot,
        move || {
            Ok(Box::new(GatedSource {
                pending: first,
                position: 0,
                gate: gate_rx,
            }) as Box<dyn PcmSource>)
        },
        LiveMode::Machine {
            engines: online(engines_with(
                LengthStt(Arc::clone(&lengths)),
                FakeTranslator,
                FakeTts,
            )),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    (live, gate_tx, lengths)
}

/// Pauza wycofuje zapas: po utracie strumienia nie wraca wypowiedź sprzed pauzy.
/// Mutacja: zapas nieczyszczony przy zmianie epoki oddaje najpierw krótki segment.
#[test]
fn speech_kept_before_a_pause_is_not_spoken_after_an_outage() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let (live, gate, lengths) = start_gated(&slot, &mut kit, speech(1));
    wait_until("wypowiedź sprzed pauzy w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= speech(1).len()
    });
    live.set_paused(true);
    live.set_paused(false);
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    gate.send(speech(3)).expect("mowa po pauzie");
    wait_until("segment w STT", || !lengths.lock().unwrap().is_empty());
    assert!(
        lengths.lock().unwrap()[0] > 2 * SAMPLE_RATE as usize,
        "pierwsza w STT ma być wypowiedź po pauzie"
    );
    live.stop();
}

/// Segment otwarty w chwili pauzy nie łączy się z mową po wznowieniu.
/// Mutacja: brak zamknięcia VAD przy zmianie epoki oddaje segment sprzed pauzy.
#[test]
fn a_segment_open_at_the_pause_is_withdrawn() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let first = tone(0.08, SAMPLE_RATE as usize);
    let (live, gate, lengths) = start_gated(&slot, &mut kit, first.clone());
    wait_until("mowa sprzed pauzy w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= first.len()
    });
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    live.set_paused(true);
    live.set_paused(false);
    gate.send(tone(0.001, SAMPLE_RATE as usize)).expect("cisza");
    gate.send(speech(3)).expect("mowa po pauzie");
    wait_until("segment w STT", || !lengths.lock().unwrap().is_empty());
    assert!(
        lengths.lock().unwrap()[0] > 2 * SAMPLE_RATE as usize,
        "segment sprzed pauzy nie idzie do STT"
    );
    live.stop();
}

/// Pauza każe klientowi zapomnieć niewysłany dźwięk, a po dłuższej ciszy wypowiedź sprzed
/// pauzy jest zamknięta i nie zabiera pierwszego zdania po wznowieniu.
/// Mutacja: brak `discard_pending` daje 0; brak zerowania epoki wypowiedzi gubi „Amen".
#[test]
fn a_pause_discards_client_audio_and_keeps_the_first_sentence_after_it() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let (live, gate, _lengths) = start_gated(&slot, &mut kit, Vec::new());
    kit.deliver(TranscriptEvent::Interim("Ave".into()));
    live.set_paused(true);
    wait_until("dźwięk zapomniany przez klienta", || {
        kit.discarded.load(Ordering::SeqCst) == 1
    });
    let silence = 3 * SAMPLE_RATE as usize + 1600;
    gate.send(tone(0.08, silence)).expect("mowa w pauzie");
    wait_until("cisza zamiast mowy w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= silence
    });
    live.set_paused(false);
    kit.deliver(TranscriptEvent::Final("Amen".into()));
    wait_until("pierwsze zdanie po pauzie", || {
        live.snapshot().last_text.as_deref() == Some("Amen")
    });
    live.stop();
}

/// Zapas starcza na czas wykrycia zerwanego połączenia (ok. 10 s).
/// Mutacja: zapas 8 s oddaje tylko 2 z 4 wypowiedzi.
#[test]
fn an_outage_noticed_late_loses_no_speech() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let input: Vec<f32> = (0..4).flat_map(|_| speech(3)).collect();
    let total = input.len();
    let (live, _gate, lengths) = start_gated(&slot, &mut kit, input);
    wait_until("całe wejście w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= total
    });
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("wszystkie wypowiedzi w STT", || {
        lengths.lock().unwrap().len() == 4
    });
    assert_eq!(live.snapshot().dropped, 0, "nic nie przepadło");
    live.stop();
}

/// Wymuszone cięcie po 5 s: koniec wypowiedzi w strumieniu wypada dokładnie na granicy
/// segmentu z VAD (najcichsza ramka), a nie w chwili, gdy VAD ją wybrał.
/// Mutacja: dźwięk wysyłany bez czekania na decyzję VAD przesuwa koniec o kilka ramek.
#[test]
fn a_forced_cut_ends_the_streaming_utterance_at_the_segment_boundary() {
    const FRAME: usize = 1024;
    let boundary = 73 * FRAME;
    let mut input = tone(0.08, 72 * FRAME);
    input.extend(tone(0.03, FRAME));
    input.extend(tone(0.08, 30 * FRAME + 300));
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let (live, _gate, lengths) = start_gated(&slot, &mut kit, input.clone());
    wait_until("całe wejście w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= input.len()
    });
    {
        let log = kit.log.lock().unwrap();
        assert_eq!(
            log.ends,
            [boundary],
            "koniec wypowiedzi na granicy segmentu"
        );
        assert!(log.audio == input, "strumień dostaje każdą próbkę raz");
    }
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("zachowany segment w STT", || {
        !lengths.lock().unwrap().is_empty()
    });
    assert_eq!(lengths.lock().unwrap()[0], boundary);
    live.stop();
}

/// Finał pokrywa tylko wypowiedzi, na które odpowiada: następna, już zakończona, zostaje
/// w zapasie i po utracie strumienia idzie do STT.
/// Mutacja: czyszczenie całego zapasu przy finale gubi drugą wypowiedź.
#[test]
fn a_final_releases_only_the_segments_it_covers() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let mut input = speech(1);
    input.extend(speech(3));
    let (live, _gate, lengths) = start_gated(&slot, &mut kit, input);
    wait_until("dwie zakończone wypowiedzi", || {
        kit.ended.load(Ordering::SeqCst) == 2
    });
    kit.deliver(TranscriptEvent::Final("Ave Maria".into()));
    kit.deliver(TranscriptEvent::Covered(1));
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("druga wypowiedź w STT", || {
        !lengths.lock().unwrap().is_empty()
    });
    assert!(
        lengths.lock().unwrap()[0] > 2 * SAMPLE_RATE as usize,
        "pierwsza wypowiedź ma już finał"
    );
    live.stop();
}

/// Mowa, która nie zmieściła się w zapasie, jest policzona jako pominięta dopiero przy
/// utracie strumienia. Mutacja: brak doliczenia zostawia 0.
#[test]
fn speech_that_outgrew_the_reserve_is_counted_as_dropped() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let input: Vec<f32> = (0..7).flat_map(|_| speech(4)).collect();
    let total = input.len();
    let (live, _gate, _lengths) = start_gated(&slot, &mut kit, input);
    wait_until("całe wejście w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= total
    });
    kit.deliver(TranscriptEvent::Interim("Ave".into()));
    assert_eq!(
        live.snapshot().dropped,
        0,
        "strumień działa: nic nie przepadło"
    );
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("pominięte wypowiedzi w migawce", || {
        live.snapshot().dropped >= 2
    });
    live.stop();
}

/// Milczący mikrofon jest ważniejszy niż utrata strumienia: to jego trzeba naprawić najpierw.
/// Mutacja: ostrzeżenie o strumieniu przed ostrzeżeniem o wejściu.
#[test]
fn a_silent_microphone_is_reported_before_a_lost_stream() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let (live, _gate, _lengths) = start_gated(&slot, &mut kit, Vec::new());
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    wait_until("ostrzeżenie o mikrofonie", || {
        live.snapshot()
            .error
            .is_some_and(|error| error.starts_with("Mikrofon nie przekazuje dźwięku"))
    });
    live.stop();
}

/// Mikrofon, który otwiera się po limicie, nie zostawia płatnej sesji rozpoznawania.
/// Mutacja: klient tworzony przed otwarciem źródła albo przed sprawdzeniem stopu.
#[test]
fn no_streaming_session_starts_when_the_microphone_opens_too_late() {
    struct Late(mpsc::Sender<()>);
    impl PcmSource for Late {
        fn read(&mut self, _max: usize) -> Vec<f32> {
            Vec::new()
        }
        fn error(&self) -> Option<String> {
            None
        }
    }
    impl Drop for Late {
        fn drop(&mut self) {
            let _ = self.0.send(());
        }
    }
    let mut kit = StreamingKit::new();
    let create = kit.take().expect("klient");
    let created = Arc::new(AtomicBool::new(false));
    let created_in = Arc::clone(&created);
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let (closed_tx, closed_rx) = mpsc::channel();
    let slot = BroadcastSlot::new();
    let result = LiveBroadcast::start_with_timeout(
        &slot,
        move || {
            let _ = release_rx.recv();
            Ok(Box::new(Late(closed_tx)) as Box<dyn PcmSource>)
        },
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: Some(Box::new(move || {
                created_in.store(true, Ordering::SeqCst);
                create()
            })),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
        Duration::from_millis(50),
    );
    assert!(result.is_err(), "start ma się poddać po limicie");
    release_tx.send(()).expect("mikrofon się otwiera");
    closed_rx
        .recv_timeout(DEADLINE)
        .expect("spóźniony mikrofon zamknięty");
    assert!(!created.load(Ordering::SeqCst), "sesja nie powstaje");
}

/// `stop()` woła `streaming.stop()` i wraca przed sekundą.
/// Mutacja: brak wywołania `stop` zostawia flagę fałszywą.
#[test]
fn stop_calls_streaming_stop_and_returns_within_a_second() {
    let mut kit = StreamingKit::new();
    let stopped = Arc::clone(&kit.stopped);
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource)),
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: kit.take(),
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");

    // Zatrzymanie zaraz po otwarciu mikrofonu kończy wątek, zanim powstanie sesja: czekamy na nią.
    kit.deliver(TranscriptEvent::Connected);
    let began = Instant::now();
    live.stop();
    assert!(
        began.elapsed() < Duration::from_secs(1),
        "stop trwał {:?}",
        began.elapsed()
    );
    assert!(stopped.load(Ordering::SeqCst), "streaming.stop wołane");
}

/// Tłumacz zapisujący teksty: dowód, co doszło do tłumaczenia.
struct RecordingTranslator(Arc<Mutex<Vec<String>>>);

impl Translator for RecordingTranslator {
    fn translate(&mut self, text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        self.0.lock().unwrap().push(text.to_owned());
        Ok("Zdrowaś Mario".into())
    }
}

/// Tekst, który przyszedł w pauzie albo tuż po krótkiej pauzie, pochodzi z mowy sprzed niej.
/// Mutacja: epoka z chwili nadejścia tekstu puszcza „sprzed pauzy" do tłumaczenia.
#[test]
fn text_arriving_in_or_right_after_a_short_pause_is_withdrawn() {
    for interim_in_pause in [true, false] {
        let mut kit = StreamingKit::new();
        let slot = BroadcastSlot::new();
        let texts = Arc::new(Mutex::new(Vec::new()));
        let live = LiveBroadcast::start(
            &slot,
            || Ok(Box::new(SilentSource) as Box<dyn PcmSource>),
            LiveMode::Machine {
                engines: engines_with(FakeStt, RecordingTranslator(Arc::clone(&texts)), FakeTts),
                languages: languages(),
                streaming: kit.take(),
            },
            MemorySink::default(),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        )
        .expect("start transmisji");
        // Pętla już działa, zanim przyjdzie pauza.
        kit.deliver(TranscriptEvent::Connected);
        live.set_paused(true);
        wait_until("pauza zauważona", || {
            kit.discarded.load(Ordering::SeqCst) == 1
        });
        if interim_in_pause {
            kit.deliver(TranscriptEvent::Interim("sprzed".into()));
        }
        live.set_paused(false);
        kit.deliver(TranscriptEvent::Final("sprzed pauzy".into()));
        time_of_first_text();
        kit.deliver(TranscriptEvent::Interim("po".into()));
        kit.deliver(TranscriptEvent::Final("po pauzie".into()));
        wait_until("tłumaczenie", || !texts.lock().unwrap().is_empty());
        live.stop();
        assert_eq!(
            *texts.lock().unwrap(),
            ["po pauzie"],
            "tekst częściowy w pauzie: {interim_in_pause}"
        );
    }
}

/// Mowa zaraz po wznowieniu nie dostaje początku sprzed pauzy (bufor przed segmentem).
/// Mutacja: samo `flush` zostawia ogon przerwanego segmentu.
#[test]
fn speech_right_after_a_pause_starts_clean() {
    let mut clean = Vad::default();
    let after = speech(3);
    let expected: usize = after
        .as_chunks::<FRAME_SAMPLES>()
        .0
        .iter()
        .flat_map(|frame| clean.push_frame(frame))
        .map(|segment| segment.len())
        .sum();
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let first = tone(0.08, SAMPLE_RATE as usize);
    let (live, gate, lengths) = start_gated(&slot, &mut kit, first.clone());
    wait_until("mowa sprzed pauzy w strumieniu", || {
        kit.pushed.load(Ordering::SeqCst) >= first.len()
    });
    kit.deliver(TranscriptEvent::Unavailable(EngineError::Timeout));
    live.set_paused(true);
    wait_until("pauza zauważona", || {
        kit.discarded.load(Ordering::SeqCst) == 2
    });
    live.set_paused(false);
    gate.send(after).expect("mowa po pauzie");
    wait_until("segment w STT", || !lengths.lock().unwrap().is_empty());
    assert_eq!(lengths.lock().unwrap()[0], expected);
    live.stop();
}

/// Wyjście, które czeka w `send` do zwolnienia przez test.
struct StuckSink {
    entered: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
}

impl Sink for StuckSink {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        let _ = self.entered.send(());
        let _ = self.release.recv();
        Ok(())
    }
}

/// Stop zamyka płatną sesję od razu, choć wyjście wisi w wysyłce.
/// Mutacja: najpierw `pipeline.stop()` czeka na wyjście, a sesja zostaje otwarta.
#[test]
fn stop_closes_the_session_before_a_stuck_output() {
    let mut kit = StreamingKit::new();
    let slot = BroadcastSlot::new();
    let (entered_tx, entered) = mpsc::channel();
    let (release, release_rx) = mpsc::channel();
    let live = LiveBroadcast::start(
        &slot,
        || Ok(Box::new(SilentSource) as Box<dyn PcmSource>),
        LiveMode::Machine {
            engines: engines_with(FakeStt, FakeTranslator, FakeTts),
            languages: languages(),
            streaming: kit.take(),
        },
        StuckSink {
            entered: entered_tx,
            release: release_rx,
        },
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    entered.recv_timeout(DEADLINE).expect("wyjście w wysyłce");
    live.request_stop();
    wait_until("sesja zamknięta", || kit.stopped.load(Ordering::SeqCst));
    drop(release);
    live.stop();
}

/// Opóźnienie w oknie liczy się od końca mowy w nagraniu, więc obejmuje też ciszę, po której
/// VAD zamyka fragment (tryb lokalny: 1 s po krótkiej mowie).
/// Mutacja: czas liczony od oddania fragmentu do potoku daje kilka milisekund.
#[test]
fn shown_latency_starts_when_the_speaker_stops() {
    let slot = BroadcastSlot::new();
    let live = LiveBroadcast::start(
        &slot,
        || {
            Ok(Box::new(RealTimeRampSource {
                data: utterance(),
                position: 0,
                reads: 1,
                started: Instant::now(),
            }) as Box<dyn PcmSource>)
        },
        LiveMode::Machine {
            engines: fake_engines(),
            languages: languages(),
            streaming: None,
        },
        MemorySink::default(),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("start transmisji");
    wait_until("opóźnienie zdania w oknie", || {
        live.snapshot().latency_ms > 0
    });
    let latency = live.snapshot().latency_ms;
    assert!((900..4000).contains(&latency), "opóźnienie {latency} ms");
    live.stop();
}

// ---------------------------------------------------------------------------
// Utrata i powrót mikrofonu (#957)
// ---------------------------------------------------------------------------

/// Ostrzeżenie, gdy transmisja czeka na mikrofon.
const MICROPHONE_WARNING: &str = "Mikrofon odłączony. Podłącz go, transmisja czeka.";

/// Kabel mikrofonu w ręku testu.
#[derive(Default)]
struct Cable {
    unplugged: AtomicBool,
    /// Nieudane próby otwarcia.
    refused: AtomicUsize,
}

/// Mikrofon w czasie rzeczywistym. Po wyjęciu kabla strumień jest martwy, dopóki ktoś go nie
/// otworzy ponownie, jak w `cpal` na Windows. Bez dźwięku z kanału oddaje cichy szum.
struct CableSource {
    cable: Arc<Cable>,
    dead: bool,
    speech: mpsc::Receiver<Vec<f32>>,
    playing: Vec<f32>,
    /// Kiedy gotowa jest następna porcja.
    due: Instant,
}

impl PcmSource for CableSource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        self.dead |= self.cable.unplugged.load(Ordering::SeqCst);
        if self.dead {
            return Vec::new();
        }
        // Do wyznaczonej chwili, nie o stały czas: macOS w CI śpi dłużej, niż prosimy.
        self.due += Duration::from_millis(20);
        thread::sleep(self.due.saturating_duration_since(Instant::now()));
        if self.playing.is_empty() {
            self.playing = self.speech.try_recv().unwrap_or_default();
        }
        if self.playing.is_empty() {
            return tone(0.001, 320);
        }
        let count = self.playing.len().min(320);
        self.playing.drain(..count).collect()
    }

    fn error(&self) -> Option<String> {
        self.dead
            .then(|| "Urządzenie audio zostało odłączone.".to_string())
    }

    fn can_reopen(&self) -> bool {
        true
    }

    fn reopen(&mut self) -> Reopen {
        if self.cable.unplugged.load(Ordering::SeqCst) {
            self.cable.refused.fetch_add(1, Ordering::SeqCst);
            return Reopen::Failed;
        }
        self.dead = false;
        self.playing.clear();
        self.due = Instant::now();
        Reopen::Opened
    }
}

/// Transmisja z mikrofonem na kablu.
struct CableKit {
    live: LiveBroadcast,
    cable: Arc<Cable>,
    speech: mpsc::Sender<Vec<f32>>,
    heard: mpsc::Receiver<Vec<f32>>,
}

impl CableKit {
    fn start(mode: LiveMode) -> Self {
        let cable = Arc::new(Cable::default());
        let source_cable = Arc::clone(&cable);
        let (speech, speech_rx) = mpsc::channel();
        let (sink, heard) = mpsc::channel();
        let live = LiveBroadcast::start(
            &BroadcastSlot::new(),
            move || {
                Ok(Box::new(CableSource {
                    cable: source_cable,
                    dead: false,
                    speech: speech_rx,
                    playing: Vec::new(),
                    due: Instant::now(),
                }))
            },
            mode,
            ChannelSink(sink),
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        )
        .expect("start transmisji");
        Self {
            live,
            cable,
            speech,
            heard,
        }
    }

    fn unplug(&self) {
        self.cable.unplugged.store(true, Ordering::SeqCst);
        wait_until("ostrzeżenie o mikrofonie", || {
            self.live.snapshot().error.as_deref() == Some(MICROPHONE_WARNING)
        });
    }

    /// Podłącza kabel po pierwszej nieudanej próbie: następna wypada 3,5 s po utracie.
    fn plug_after_a_failed_attempt(&self) {
        wait_until("nieudana próba otwarcia", || {
            self.cable.refused.load(Ordering::SeqCst) > 0
        });
        assert!(!self.live.snapshot().finished, "transmisja trwa");
        self.cable.unplugged.store(false, Ordering::SeqCst);
        wait_until("koniec ostrzeżenia", || {
            self.live.snapshot().error.is_none()
        });
    }

    /// Czeka, aż do słuchaczy dojdzie głośny dźwięk; zwraca czas trwania ciszy przed nim.
    fn wait_for_sound(&self) -> usize {
        let deadline = Instant::now() + DEADLINE;
        let mut silent = 0;
        while Instant::now() < deadline {
            let Ok(frame) = self.heard.recv_timeout(DEADLINE) else {
                break;
            };
            if frame.iter().any(|sample| sample.abs() > 0.05) {
                return silent;
            }
            silent += frame.len();
        }
        panic!("dźwięk nie doszedł do słuchaczy");
    }
}

fn machine(stt: impl Stt + Send + 'static, streaming: Option<StreamingFactory>) -> LiveMode {
    let engines = engines_with(stt, FakeTranslator, FakeTts);
    LiveMode::Machine {
        engines: if streaming.is_some() {
            online(engines)
        } else {
            engines
        },
        languages: languages(),
        streaming,
    }
}

/// Mutacja: brak ciszy w czasie czekania zrywa strumień słuchaczy.
#[test]
fn voice_mode_waits_for_the_microphone_and_plays_it_again() {
    let kit = CableKit::start(LiveMode::Voice(VoiceConfig::default()));
    kit.speech.send(tone(0.3, SAMPLE_RATE as usize)).unwrap();
    kit.wait_for_sound();
    kit.unplug();
    // Ostatnia porcja może jeszcze zawierać dźwięk sprzed utraty.
    wait_until("cisza u słuchaczy", || {
        let frame = kit.heard.recv_timeout(DEADLINE).expect("porcja");
        frame.iter().all(|sample| *sample == 0.0)
    });
    kit.plug_after_a_failed_attempt();
    kit.speech.send(tone(0.3, SAMPLE_RATE as usize)).unwrap();
    let silent = kit.wait_for_sound();
    // Od utraty do powrotu mijają 3 s; cisza płynie przez cały ten czas.
    assert!(silent > 2 * 24_000, "tylko {silent} próbek ciszy");
    assert_eq!(kit.live.snapshot().dropped, 0, "czekanie to nie strata");
    kit.live.stop();
}

/// Zdania sprzed utraty i po powrocie są osobne, a czekanie nie liczy się do opóźnienia.
#[test]
fn machine_mode_translates_the_next_sentence_after_the_microphone_returns() {
    let lengths = Arc::new(Mutex::new(Vec::new()));
    let kit = CableKit::start(machine(LengthStt(Arc::clone(&lengths)), None));
    // Kabel wypada w środku zdania.
    kit.speech
        .send(tone(0.08, 4 * SAMPLE_RATE as usize))
        .unwrap();
    wait_until("mowa na wejściu", || kit.live.snapshot().input_rms > 0.05);
    kit.unplug();
    kit.plug_after_a_failed_attempt();
    let before = lengths.lock().unwrap().len();
    while kit.heard.try_recv().is_ok() {}
    kit.speech.send(utterance()).unwrap();
    kit.wait_for_sound();
    let lengths = lengths.lock().unwrap().clone();
    assert_eq!(lengths.len(), before + 1, "{lengths:?}");
    let next = lengths[before];
    assert!(
        next < 2 * SAMPLE_RATE as usize,
        "zdania sklejone: {next} próbek"
    );
    let snapshot = wait_for("opóźnienie", || {
        Some(kit.live.snapshot()).filter(|snapshot| snapshot.last_text.is_some())
    });
    assert!(snapshot.latency_ms < 2500, "{snapshot:?}");
    assert_eq!(snapshot.dropped, 0, "czekanie to nie strata");
    kit.live.stop();
}

/// Strumień dostaje ciszę w czasie czekania, więc usługa zamyka zdanie i się nie rozłącza.
#[test]
fn streaming_gets_silence_while_the_microphone_is_away() {
    let mut streaming = StreamingKit::new();
    let kit = CableKit::start(machine(FakeStt, streaming.take()));
    kit.speech
        .send(tone(0.08, 4 * SAMPLE_RATE as usize))
        .unwrap();
    wait_until("mowa w strumieniu", || {
        streaming.pushed.load(Ordering::SeqCst) > SAMPLE_RATE as usize
    });
    kit.unplug();
    let at_loss = streaming.pushed.load(Ordering::SeqCst);
    wait_until("koniec zdania w strumieniu", || {
        streaming.ended.load(Ordering::SeqCst) == 1
    });
    kit.plug_after_a_failed_attempt();
    let silence = streaming.pushed.load(Ordering::SeqCst) - at_loss;
    assert!(
        silence > 2 * SAMPLE_RATE as usize,
        "tylko {silence} próbek ciszy"
    );
    assert_eq!(streaming.discarded.load(Ordering::SeqCst), 0);
    kit.live.stop();
}

#[test]
fn stop_ends_the_wait_for_the_microphone_at_once() {
    for mode in [
        LiveMode::Voice(VoiceConfig::default()),
        machine(FakeStt, None),
    ] {
        let kit = CableKit::start(mode);
        kit.unplug();
        let began = Instant::now();
        kit.live.stop();
        assert!(
            began.elapsed() < Duration::from_millis(500),
            "stop trwał {:?}",
            began.elapsed()
        );
    }
}
