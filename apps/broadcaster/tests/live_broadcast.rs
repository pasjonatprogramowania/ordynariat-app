//! Testy silnika transmisji na żywo (issue #661, wycinek 1): źródło PCM, wątek
//! przechwytywania, kolejka drop-oldest do wyjścia, snapshot, stop i pauza.
//!
//! Wyjście to prawdziwy `TunnelServer` na `127.0.0.1` z atrapą enkodera; testy
//! synchronizują się kanałami i terminami, bez `sleep` jako dowodu.

use broadcaster::chunking::SAMPLE_RATE;
use broadcaster::live::{LiveBroadcast, LiveMode, PcmSource};
use broadcaster::mp3_sidecar::{EncoderKind, Mp3SidecarConfig, SidecarMp3Encoder};
use broadcaster::pipeline::{EngineError, Engines, Languages, Mode, Stt, Translator, Tts};
use broadcaster::server_sink::{SecretString, ServerSink, ServerSinkConfig};
use broadcaster::session::BroadcastSlot;
use broadcaster::sink::{Sink, SinkError, StreamMode};
use broadcaster::tunnel::{Mp3Encoder, TunnelServer};
use broadcaster::voice::VoiceConfig;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::{Duration, Instant};

/// Górny limit oczekiwania na zdarzenie w teście (nigdy nie jest usypianiem).
const DEADLINE: Duration = Duration::from_secs(5);

/// Czeka na warunek bez usypiania; po terminie podaje, czego nie doczekano.
fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + DEADLINE;
    while !condition() {
        assert!(Instant::now() < deadline, "nie doczekano: {what}");
        thread::yield_now();
    }
}

fn tone(rms: f32, samples: usize) -> Vec<f32> {
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..samples)
        .map(|i| (i as f32 / 7.0).sin() * amplitude)
        .collect()
}

/// Jedna wypowiedź: 1 s mowy + 0,7 s ciszy (VAD emituje jeden segment).
fn utterance() -> Vec<f32> {
    let mut samples = tone(0.08, SAMPLE_RATE as usize);
    samples.extend(tone(0.001, (0.7 * SAMPLE_RATE as f32) as usize));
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

/// Źródło rampy w małych, nieregularnych porcjach w czasie rzeczywistym: co piąta
/// porcja spóźnia się o 20 ms, jak mikrofon, który nie oddaje próbek na żądanie.
struct RealTimeRampSource {
    data: Vec<f32>,
    position: usize,
    reads: usize,
}

impl PcmSource for RealTimeRampSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let count = 160.min(max).min(self.data.len() - self.position);
        if count == 0 {
            return Vec::new();
        }
        let extra_ms = if self.reads.is_multiple_of(5) { 20 } else { 0 };
        self.reads += 1;
        thread::sleep(Duration::from_millis(10 + extra_ms));
        let samples = self.data[self.position..self.position + count].to_vec();
        self.position += count;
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

fn fake_engines() -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(FakeStt),
        translator: Box::new(FakeTranslator),
        tts: Box::new(FakeTts),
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
        || Ok(Box::new(ToneSource::new(16_000 * 2))),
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
    wait_until("ostatni rozpoznany tekst", || {
        live.snapshot().last_text.as_deref() == Some("Ave Maria")
    });
    assert_eq!(
        live.snapshot().last_translation.as_deref(),
        Some("Zdrowaś Mario")
    );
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
                return Vec::new();
            }
            self.released = true;
        }
        let start = self.position - self.first.len();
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
    wait_until("błąd wyjścia w migawce", || {
        live.snapshot().error.is_some()
    });
    let error = live.snapshot().error.expect("błąd wyjścia");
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
        || Ok(Box::new(ToneSource::new(16_000))),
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
        },
        || {
            Ok(Box::new(GatedScriptSource {
                first: utterance(),
                second: utterance(),
                position: 0,
                gate: resume_rx,
                released: false,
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
    assert!(
        frames_rx.try_recv().is_err(),
        "wynik spóźnionego silnika nie trafia do wyjścia"
    );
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
