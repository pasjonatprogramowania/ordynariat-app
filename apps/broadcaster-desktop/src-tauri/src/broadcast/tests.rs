//! Testy transmisji na fałszywych zależnościach: bez mikrofonu, ffmpeg, cloudflared
//! i sieci poza `127.0.0.1`.

use super::*;
use crate::online_stages::{OnlinePreset, OnlineStages};
use broadcaster::live::{PcmSource, Reopen};
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use broadcaster::server_sink::MemorySecretStore;
use broadcaster::sink::SinkError;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::AtomicUsize;
use std::sync::mpsc::{Receiver, Sender, channel};

/// Próbkowanie fałszywego wejścia (jak w bibliotece).
const SAMPLE_RATE: u32 = 16_000;

/// Sygnał sinusoidalny o podanym RMS (bez ciszy: VAD nie kończy segmentu).
fn tone(rms: f32, samples: usize) -> Vec<f32> {
    let amplitude = rms * std::f32::consts::SQRT_2;
    (0..samples)
        .map(|i| (i as f32 / 7.0).sin() * amplitude)
        .collect()
}

/// Jedna wypowiedź: 1 s mowy i 1,2 s ciszy (VAD emituje jeden segment).
fn utterance() -> Vec<f32> {
    let mut samples = tone(0.08, SAMPLE_RATE as usize);
    samples.extend(tone(0.001, (1.2 * SAMPLE_RATE as f32) as usize));
    samples
}

/// Ciągły ton w tempie czasu rzeczywistego (co 100 ms porcja 1600 próbek).
#[derive(Default)]
struct PacedTone {
    last: Option<Instant>,
}

impl PcmSource for PacedTone {
    fn read(&mut self, max: usize) -> Vec<f32> {
        if self
            .last
            .is_some_and(|last| last.elapsed() < Duration::from_millis(100))
        {
            return Vec::new();
        }
        self.last = Some(Instant::now());
        tone(0.3, max.min(1600))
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

/// Urządzenie, które po kilku porcjach zgłasza odłączenie.
struct DyingSource {
    reads: usize,
}

impl PcmSource for DyingSource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        if self.reads < 3 {
            self.reads += 1;
            return tone(0.3, 1600);
        }
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        (self.reads >= 3).then(|| "Urządzenie audio zostało odłączone.".to_string())
    }
}

/// Urządzenie zgłaszające odłączenie po kilku porcjach, dopiero gdy test na to pozwoli.
struct GatedDyingSource {
    reads: usize,
    ready: Arc<AtomicBool>,
}

impl PcmSource for GatedDyingSource {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        if !self.ready.load(Ordering::SeqCst) {
            return Vec::new();
        }
        if self.reads < 3 {
            self.reads += 1;
            return tone(0.3, 1600);
        }
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        (self.reads >= 3).then(|| "Urządzenie audio zostało odłączone.".to_string())
    }
}

/// Silnik STT zwracający stałą wypowiedź.
struct FakeStt;

impl Stt for FakeStt {
    fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        Ok("Ave Maria".into())
    }
}

/// Silnik tłumaczenia zwracający stałe zdanie.
struct FakeTranslator;

impl Translator for FakeTranslator {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        Ok("Zdrowaś Mario".into())
    }
}

/// Silnik syntezy zwracający krótki ton.
struct FakeTts;

impl Tts for FakeTts {
    fn synthesize(&mut self, _text: &str, _lang: &str) -> Result<Vec<f32>, EngineError> {
        Ok(tone(0.2, 1600))
    }
}

/// Silniki zastępcze: rozpoznają i tłumaczą stałe zdania bez sieci i procesów.
fn fake_engines() -> Engines {
    Engines {
        mode: Mode::Local,
        stt: Box::new(FakeStt),
        translator: Box::new(FakeTranslator),
        tts: Box::new(FakeTts),
    }
}

/// Enkoder zwracający bajty z długością porcji (widoczne w strumieniu).
struct FakeEncoder;

impl Mp3Encoder for FakeEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        Ok(format!("mp3:{};", pcm.len()).into_bytes())
    }
}

/// Enkoder, który nie udaje się, dopóki licznik `failures` nie spadnie do zera.
/// Pierwsza udana porcja czeka (z limitem) na znak testu, gdy `warning_seen` jest podane:
/// inaczej sukces mógł zdjąć ostrzeżenie, zanim test je odczytał.
struct FailingEncoder {
    failures: Arc<AtomicUsize>,
    warning_seen: Option<Arc<Mutex<Receiver<()>>>>,
    waited: bool,
}

impl Mp3Encoder for FailingEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        let remaining = self.failures.load(Ordering::SeqCst);
        let failed = remaining > 0;
        if failed {
            self.failures.store(remaining - 1, Ordering::SeqCst);
            return Err(SinkError::Io(
                "test: wyjście chwilowo niedostępne".to_string(),
            ));
        }
        if let Some(seen) = &self.warning_seen
            && !self.waited
        {
            self.waited = true;
            let _ = lock(seen).recv_timeout(Duration::from_secs(10));
        }
        FakeEncoder.encode(pcm)
    }
}

/// Enkoder zapamiętujący, czy przyszła cisza (pauza) albo głos.
struct SilenceProbe {
    loud: Arc<AtomicBool>,
    silent: Arc<AtomicBool>,
}

impl Mp3Encoder for SilenceProbe {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        if pcm.iter().all(|sample| *sample == 0.0) {
            self.silent.store(true, Ordering::SeqCst);
        } else {
            self.loud.store(true, Ordering::SeqCst);
        }
        FakeEncoder.encode(pcm)
    }
}

/// Enkoder, który blokuje się przy pierwszym kodowaniu, aż kanał `release` zostanie
/// zamknięty albo dostanie wiadomość.
struct BlockingEncoder {
    release: Arc<Mutex<Receiver<()>>>,
    entered: Arc<Mutex<Sender<()>>>,
}

impl Mp3Encoder for BlockingEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        let _ = lock(&self.entered).send(());
        let _ = lock(&self.release).recv();
        FakeEncoder.encode(pcm)
    }
}

/// Proces tunelu zastępczy: publiczny adres to lokalny adres serwera strumienia.
struct LocalTunnel {
    url: String,
    dropped: Arc<AtomicUsize>,
    running: Arc<AtomicBool>,
}

impl TunnelProcess for LocalTunnel {
    fn public_url(&self) -> &str {
        &self.url
    }

    fn is_running(&mut self) -> bool {
        self.running.load(Ordering::SeqCst)
    }
}

impl Drop for LocalTunnel {
    fn drop(&mut self) {
        self.dropped.fetch_add(1, Ordering::SeqCst);
    }
}

/// Zestaw zależności zastępczych z licznikami i przełącznikami awarii.
pub(crate) struct Fixture {
    tunnels_started: Arc<AtomicUsize>,
    tunnels_dropped: Arc<AtomicUsize>,
    /// Czy fałszywy proces tunelu udaje działający.
    tunnel_running: Arc<AtomicBool>,
    engines_built: Arc<AtomicUsize>,
    fail_source: Arc<AtomicBool>,
    fail_encoder: Arc<AtomicBool>,
    fail_tunnel: Arc<AtomicBool>,
}

impl Default for Fixture {
    fn default() -> Self {
        Self {
            tunnels_started: Arc::default(),
            tunnels_dropped: Arc::default(),
            tunnel_running: Arc::new(AtomicBool::new(true)),
            engines_built: Arc::default(),
            fail_source: Arc::default(),
            fail_encoder: Arc::default(),
            fail_tunnel: Arc::default(),
        }
    }
}

impl Fixture {
    /// Zależności transmisji oparte na tym zestawie.
    pub(crate) fn backends(&self) -> Backends {
        let fail_source = Arc::clone(&self.fail_source);
        let fail_encoder = Arc::clone(&self.fail_encoder);
        let fail_tunnel = Arc::clone(&self.fail_tunnel);
        let started = Arc::clone(&self.tunnels_started);
        let dropped = Arc::clone(&self.tunnels_dropped);
        let running = Arc::clone(&self.tunnel_running);
        let built = Arc::clone(&self.engines_built);
        Backends {
            devices: Arc::new(Vec::<InputDeviceInfo>::new),
            source: Arc::new(move |_device: Option<String>, _rate: u32| {
                if fail_source.load(Ordering::SeqCst) {
                    return Err("test: wejście niedostępne".to_string());
                }
                Ok(Box::new(PacedTone::default()) as Box<dyn PcmSource>)
            }),
            filter: Arc::new(|_dir: &Path, _cancel: &AtomicBool| {
                Err("test: bez filtra".to_string())
            }),
            encoder: Arc::new(move || {
                if fail_encoder.load(Ordering::SeqCst) {
                    return Err("test: enkoder niedostępny".to_string());
                }
                Ok(Box::new(FakeEncoder) as Box<dyn Mp3Encoder + Send>)
            }),
            tunnel: Arc::new(
                move |_explicit: Option<&Path>, local_url: &str, _cancel: &AtomicBool| {
                    if fail_tunnel.load(Ordering::SeqCst) {
                        return Err("test: tunel niedostępny".to_string());
                    }
                    started.fetch_add(1, Ordering::SeqCst);
                    Ok(Box::new(LocalTunnel {
                        url: local_url.to_string(),
                        dropped: Arc::clone(&dropped),
                        running: Arc::clone(&running),
                    }) as Box<dyn TunnelProcess>)
                },
            ),
            tunnel_retry: TunnelRetry {
                delays: vec![Duration::from_millis(10); 3],
                stable_after: Duration::from_secs(60),
            },
            engines: Some(Arc::new(move || {
                built.fetch_add(1, Ordering::SeqCst);
                Ok(fake_engines())
            })),
            endpoints: Endpoints::default(),
            source_open_timeout: SOURCE_OPEN_TIMEOUT,
        }
    }
}

/// Kończy proces tunelu i nie pozwala uruchomić go od nowa.
fn lose_tunnel_for_good(fixture: &Fixture) {
    fixture.fail_tunnel.store(true, Ordering::SeqCst);
    fixture.tunnel_running.store(false, Ordering::SeqCst);
}

/// Kontroler z magazynem w pamięci i fałszywymi zależnościami.
pub(crate) fn controller() -> BroadcastController {
    controller_with(Fixture::default().backends())
}

/// Kontroler z podanymi zależnościami.
pub(crate) fn controller_with(backends: Backends) -> BroadcastController {
    BroadcastController::with_backends(Box::new(MemorySecretStore::default()), false, backends)
}

/// Ustawienia transmisji głosu tłumacza przez tunel.
pub(crate) fn tunnel_voice_settings() -> Settings {
    Settings {
        translation: TranslationMode::Voice,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    }
}

/// Ustawienia transmisji głosu tłumacza na serwer nadawczy pod podanym adresem.
fn server_voice_settings(url: &str) -> Settings {
    Settings {
        translation: TranslationMode::Voice,
        distribution: Distribution::Server,
        server_url: Some(url.to_string()),
        ..Settings::default()
    }
}

/// Fałszywy serwer nadawczy na `127.0.0.1`: przyjmuje jedno połączenie i zbiera bajty.
fn fake_ingest() -> (String, Arc<Mutex<Vec<u8>>>) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port testowy");
    let url = format!("http://{}", listener.local_addr().expect("adres"));
    let received = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&received);
    std::thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else {
            return;
        };
        let mut head = Vec::new();
        let mut byte = [0u8; 1];
        while !head.ends_with(b"\r\n\r\n") {
            match stream.read(&mut byte) {
                Ok(1) => head.push(byte[0]),
                _ => return,
            }
        }
        let _ = stream.write_all(b"HTTP/1.0 200 OK\r\n\r\n");
        let mut buffer = [0u8; 4096];
        loop {
            match stream.read(&mut buffer) {
                Ok(0) | Err(_) => return,
                Ok(read) => lock(&sink).extend_from_slice(&buffer[..read]),
            }
        }
    });
    (url, received)
}

/// Czyta strumień z adresu `http://…` aż pojawi się `needle` (albo upłynie limit).
fn read_stream(url: &str, needle: &[u8]) -> Vec<u8> {
    let rest = url.strip_prefix("http://").expect("adres http");
    let (authority, path) = rest.split_once('/').expect("ścieżka strumienia");
    let mut stream = TcpStream::connect(authority).expect("połączenie z tunelem");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .expect("limit odczytu");
    write!(stream, "GET /{path} HTTP/1.0\r\nHost: {authority}\r\n\r\n").expect("żądanie");
    let mut received = Vec::new();
    let mut buffer = [0u8; 1024];
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline && !contains(&received, needle) {
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(read) => received.extend_from_slice(&buffer[..read]),
        }
    }
    received
}

/// Czy `needle` występuje w `haystack`.
fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

/// Czy migawka transmisji niesie już błąd wyjścia z [`FailingEncoder`]. Licznik
/// `failed` rośnie chwilę wcześniej, więc nie wystarcza jako znak, że błąd widać.
fn output_error_visible(controller: &BroadcastController) -> bool {
    lock(&controller.session)
        .live
        .as_ref()
        .and_then(|live| live.snapshot().error)
        .is_some_and(|error| error.contains("test"))
}

/// Czeka (z limitem) na warunek; asercja to dowód, pauza tylko daje czas na postęp.
pub(crate) fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !condition() {
        assert!(Instant::now() < deadline, "minął limit: {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Po mszy dziennik ma powiedzieć, jaki komputer tłumaczył i którym modelem (ADR-0162).
#[test]
fn the_log_header_names_the_processor_and_its_translator() {
    let none = Placement::for_gpu(&broadcaster::local_adapters::GpuStatus {
        available: false,
        name: None,
        reason: "test".to_string(),
        free_mib: None,
        shared_memory: false,
        integrated: None,
    });
    let light = none.with_light_mt(true, None);
    let header = |placement| {
        log_header(
            None,
            Distribution::Server,
            &Settings::default(),
            (placement, None),
        )
    };
    assert_eq!(header(Some(light))["processor"]["light_translation"], true);
    assert_eq!(header(Some(none))["processor"]["light_translation"], false);
    assert_eq!(
        header(Some(none))["processor"]["cores"],
        json!(physical_cores())
    );
    assert!(header(None)["processor"].is_null(), "tryb online");
}

#[test]
fn voice_broadcast_in_server_mode_delivers_audio_bytes_to_the_ingest() {
    let (ingest, received) = fake_ingest();
    let controller = controller();
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");

    let status = controller
        .start(Distribution::Server, None, &server_voice_settings(&ingest))
        .expect("start");
    assert_eq!(status.state, "live");
    wait_until("bajty audio w serwerze nadawczym", || {
        contains(&lock(&received), b"mp3:")
    });
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn tunnel_mode_serves_the_audio_at_the_public_stream_url() {
    let controller = controller();
    let status = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    let url = status.tunnel_url.expect("adres strumienia");
    assert!(url.ends_with("/stream.mp3"), "{url}");

    let bytes = read_stream(&url, b"mp3:");
    assert!(
        contains(&bytes, b"mp3:"),
        "słuchacz nic nie dostał: {bytes:?}"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_failed_start_frees_everything_and_the_next_start_works() {
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    let steps = [
        ("wejście", Arc::clone(&fixture.fail_source)),
        ("enkoder", Arc::clone(&fixture.fail_encoder)),
        ("tunel", Arc::clone(&fixture.fail_tunnel)),
    ];
    for (step, switch) in steps {
        switch.store(true, Ordering::SeqCst);
        let error = controller
            .start(Distribution::Tunnel, None, &tunnel_voice_settings())
            .unwrap_err();
        assert!(error.contains("test:"), "{step}: {error}");
        let status = controller.status();
        assert_eq!(status.state, "error", "{step}");
        assert_eq!(status.error.as_deref(), Some(error.as_str()), "{step}");
        assert_eq!(status.tunnel_url, None, "{step}");
        assert!(!controller.is_live(), "{step}: gniazdo zajęte po błędzie");
        assert_eq!(
            fixture.tunnels_started.load(Ordering::SeqCst),
            fixture.tunnels_dropped.load(Ordering::SeqCst),
            "{step}: proces tunelu nie został zwolniony"
        );
        switch.store(false, Ordering::SeqCst);
    }

    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start po usunięciu usterki");
    assert_eq!(started.state, "live");
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn machine_local_refuses_to_start_when_its_engines_do_not_run() {
    let controller = controller_with(Backends {
        engines: None,
        ..Fixture::default().backends()
    });
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    let error = controller
        .start(Distribution::Tunnel, None, &settings)
        .unwrap_err();
    assert!(error.contains("Uruchom silniki lokalne"), "{error}");
    assert_eq!(controller.status().state, "error");
    assert!(!controller.is_live());
}

/// Zestaw OpenRouter pyta o filtr szumu, a gdy go nie ma, msza i tak rusza (ADR-0164).
#[test]
fn openrouter_preset_asks_for_the_noise_filter_and_starts_without_it() {
    for (preset, wanted) in [(OnlinePreset::OpenRouter, 1), (OnlinePreset::Gemini, 0)] {
        let asked = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&asked);
        let controller = controller_with(Backends {
            filter: Arc::new(move |dir: &Path, _cancel: &AtomicBool| {
                assert_eq!(dir, Path::new("modele"));
                counter.fetch_add(1, Ordering::SeqCst);
                Err("test: brak sieci".to_string())
            }),
            ..Fixture::default().backends()
        });
        for key in ["openrouter_api_key", "gemini_api_key"] {
            controller.set_secret(key, "klucz-testowy").unwrap();
        }
        controller.set_models_dir(PathBuf::from("modele"));
        let settings = Settings {
            translation: TranslationMode::MachineOnline,
            distribution: Distribution::Tunnel,
            online: OnlineStages {
                preset,
                ..OnlineStages::default()
            },
            ..Settings::default()
        };
        controller
            .start(Distribution::Tunnel, None, &settings)
            .unwrap();
        assert!(controller.is_live(), "{preset:?}");
        assert_eq!(asked.load(Ordering::SeqCst), wanted, "{preset:?}");
        controller.stop();
    }
}

/// Trwa pobieranie modeli: start bierze filtr tylko z dysku, bo oba pisałyby do jednego pliku.
#[test]
fn noise_filter_is_not_downloaded_while_models_are_downloading() {
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        online: OnlineStages::new_install(),
        ..Settings::default()
    };
    for downloading in [false, true] {
        let blocked = Arc::new(AtomicBool::new(false));
        let seen = Arc::clone(&blocked);
        let controller = controller_with(Backends {
            filter: Arc::new(move |_dir: &Path, cancel: &AtomicBool| {
                seen.store(cancel.load(Ordering::SeqCst), Ordering::SeqCst);
                Err("test: bez filtra".to_string())
            }),
            ..Fixture::default().backends()
        });
        controller.set_models_dir(PathBuf::from("modele"));
        if downloading {
            controller.begin_model_download().unwrap();
        }
        let filter = controller
            .denoiser(&settings, &AtomicBool::new(false))
            .unwrap();
        assert!(filter.is_none());
        assert_eq!(blocked.load(Ordering::SeqCst), downloading);
        // Start zwalnia tylko własną blokadę.
        assert_eq!(controller.is_downloading_models(), downloading);
    }
}

#[test]
fn stop_returns_at_once_while_the_sink_is_blocked() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let controller = controller_with(Backends {
        encoder: Arc::new(move || {
            Ok(Box::new(BlockingEncoder {
                release: Arc::clone(&release),
                entered: Arc::clone(&entered),
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("wyjście weszło w kodowanie");

    let began = Instant::now();
    let status = controller.stop();
    let elapsed = began.elapsed();
    assert_eq!(status.state, "stopped");
    assert!(
        elapsed < Duration::from_millis(200),
        "stop trwał {elapsed:?}, a powinien wrócić od razu"
    );
    // Zamknięcie wyjścia (zamknięty kanał odblokowuje kodowanie) kończy zamykanie w tle.
    drop(release_tx);
    wait_until("zamknięcie w tle", || !controller.is_live());
}

#[test]
fn stop_during_connecting_cancels_the_start() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let fixture = Fixture::default();
    let base = fixture.backends();
    let controller = Arc::new(controller_with(Backends {
        tunnel: Arc::new(
            move |explicit: Option<&Path>, local_url: &str, cancel: &AtomicBool| {
                let _ = lock(&entered).send(());
                let _ = lock(&release).recv();
                (base.tunnel)(explicit, local_url, cancel)
            },
        ),
        ..fixture.backends()
    }));
    let starter = {
        let controller = Arc::clone(&controller);
        std::thread::spawn(move || {
            controller.start(Distribution::Tunnel, None, &tunnel_voice_settings())
        })
    };
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("start doszedł do tunelu");
    assert_eq!(controller.status().state, "connecting");

    let stopped = controller.stop();
    assert_eq!(stopped.state, "stopped");
    drop(release_tx);

    let result = starter.join().expect("wątek startu");
    assert!(result.is_err(), "start po zatrzymaniu nie może się udać");
    assert_eq!(controller.status().state, "stopped");
    wait_until("zwolnione gniazdo", || !controller.is_live());
    assert_eq!(
        fixture.tunnels_started.load(Ordering::SeqCst),
        fixture.tunnels_dropped.load(Ordering::SeqCst),
        "proces tunelu z przerwanego startu został na żywo"
    );
}

#[test]
fn preview_shows_the_input_level() {
    let controller = controller();
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    wait_until("poziom wejścia", || controller.preview().level_ratio > 0.0);
    let preview = controller.preview();
    assert_eq!(preview.mode, TranslationMode::Voice);
    assert!(preview.rms_dbfs.is_some());
    controller.stop();
}

#[test]
fn preview_shows_the_texts_of_the_engines() {
    let script = utterance();
    let controller = controller_with(Backends {
        source: Arc::new(move |_device: Option<String>, _rate: u32| {
            Ok(Box::new(ScriptedSource {
                data: script.clone(),
                position: 0,
            }) as Box<dyn PcmSource>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("tekst z silnika", || {
        controller.preview().source_text == "Ave Maria"
    });
    let preview = controller.preview();
    assert_eq!(preview.translated_text, "Zdrowaś Mario");
    assert_eq!(preview.mode, TranslationMode::MachineOnline);
    controller.stop();
}

/// Wszystkie ciągi czterech poleceń z okna (ADR-0161): pauza obowiązuje tylko w transmisji,
/// w której ją włączono.
#[test]
fn no_order_of_commands_carries_a_pause_to_the_next_broadcast() {
    #[derive(Clone, Copy, Debug)]
    enum Command {
        Start,
        Stop,
        Pause,
        Resume,
    }
    use Command::{Pause, Resume, Start, Stop};
    const LENGTH: u32 = 4;
    for case in 0..4_usize.pow(LENGTH) {
        let script: Vec<Command> = (0..LENGTH)
            .map(|index| [Start, Stop, Pause, Resume][case / 4_usize.pow(index) % 4])
            .collect();
        let controller = controller();
        let (mut live, mut paused) = (false, false);
        for command in &script {
            match command {
                Start => {
                    let started =
                        controller.start(Distribution::Tunnel, None, &tunnel_voice_settings());
                    assert_eq!(started.is_ok(), !live, "drugi start: {script:?}");
                    live = true;
                }
                Stop => {
                    controller.stop();
                    wait_until("zamknięcie transmisji", || !controller.is_live());
                    (live, paused) = (false, false);
                }
                Pause => {
                    controller.set_translation_paused(true);
                    paused = live;
                }
                Resume => {
                    controller.set_translation_paused(false);
                    paused = false;
                }
            }
            assert_eq!(controller.is_live(), live, "{script:?}");
            assert_eq!(controller.translation_paused(), paused, "{script:?}");
        }
    }
}

#[test]
fn translation_pause_before_start_is_ignored_and_pause_while_live_mutes_output() {
    let loud = Arc::new(AtomicBool::new(false));
    let silent = Arc::new(AtomicBool::new(false));
    let controller = controller_with(Backends {
        encoder: {
            let (loud, silent) = (Arc::clone(&loud), Arc::clone(&silent));
            Arc::new(move || {
                Ok(Box::new(SilenceProbe {
                    loud: Arc::clone(&loud),
                    silent: Arc::clone(&silent),
                }) as Box<dyn Mp3Encoder + Send>)
            })
        },
        ..Fixture::default().backends()
    });

    controller.set_translation_paused(true);
    assert!(
        !controller.translation_paused(),
        "pauza przed startem jest ignorowana"
    );
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    wait_until("głos po starcie bez pauzy", || loud.load(Ordering::SeqCst));
    assert!(
        !silent.load(Ordering::SeqCst),
        "bez pauzy nie może być ciszy"
    );
    assert!(
        !controller.translation_paused(),
        "start nie zapamiętuje pauzy sprzed startu"
    );

    controller.set_translation_paused(true);
    assert!(
        controller.translation_paused(),
        "pauza działa w trakcie transmisji"
    );
    wait_until("cisza po pauzie", || silent.load(Ordering::SeqCst));
    controller.stop();
    assert!(
        !controller.translation_paused(),
        "zatrzymanie zdejmuje pauzę"
    );
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_broadcast_that_ends_by_itself_clears_the_translation_pause() {
    let ready = Arc::new(AtomicBool::new(false));
    let controller = controller_with(Backends {
        source: {
            let ready = Arc::clone(&ready);
            Arc::new(move |_device: Option<String>, _rate: u32| {
                Ok(Box::new(GatedDyingSource {
                    reads: 0,
                    ready: Arc::clone(&ready),
                }) as Box<dyn PcmSource>)
            })
        },
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    wait_until("transmisja trwa", || controller.status().state == "live");
    controller.set_translation_paused(true);
    assert!(
        controller.translation_paused(),
        "pauza w trakcie transmisji"
    );
    ready.store(true, Ordering::SeqCst);
    wait_until("błąd po odłączeniu mikrofonu", || {
        controller.status().state == "error"
    });
    assert!(
        !controller.translation_paused(),
        "ponowienie nie może nadawać ciszy, gdy okno nie pokazuje pauzy"
    );
}

#[test]
fn a_failed_start_clears_the_translation_pause() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let controller = Arc::new(controller_with(Backends {
        tunnel: Arc::new(move |_explicit, _url, _cancel| {
            let _ = lock(&entered).send(());
            let _ = lock(&release).recv();
            Err("test: tunel niedostępny".to_string())
        }),
        ..Fixture::default().backends()
    }));
    let starter = {
        let controller = Arc::clone(&controller);
        std::thread::spawn(move || {
            controller.start(Distribution::Tunnel, None, &tunnel_voice_settings())
        })
    };
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("start doszedł do tunelu");
    controller.set_translation_paused(true);
    assert!(controller.translation_paused(), "pauza podczas łączenia");
    drop(release_tx);
    let error = starter
        .join()
        .expect("wątek startu")
        .expect_err("start bez tunelu");
    assert!(error.contains("test:"), "{error}");
    assert!(!controller.translation_paused());
}

#[test]
fn a_broadcast_that_ends_after_reaping_does_not_keep_an_ignored_pause() {
    let ready_first = Arc::new(AtomicBool::new(false));
    let loud = Arc::new(AtomicBool::new(false));
    let silent = Arc::new(AtomicBool::new(false));
    let controller = controller_with(Backends {
        source: {
            let ready_first = Arc::clone(&ready_first);
            let second = Arc::new(AtomicBool::new(false));
            Arc::new(move |_device: Option<String>, _rate: u32| {
                if !second.swap(true, Ordering::SeqCst) {
                    Ok(Box::new(GatedDyingSource {
                        reads: 0,
                        ready: Arc::clone(&ready_first),
                    }) as Box<dyn PcmSource>)
                } else {
                    Ok(Box::new(PacedTone::default()) as Box<dyn PcmSource>)
                }
            })
        },
        encoder: {
            let (loud, silent) = (Arc::clone(&loud), Arc::clone(&silent));
            Arc::new(move || {
                Ok(Box::new(SilenceProbe {
                    loud: Arc::clone(&loud),
                    silent: Arc::clone(&silent),
                }) as Box<dyn Mp3Encoder + Send>)
            })
        },
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    ready_first.store(true, Ordering::SeqCst);
    wait_until("stan błędu po odłączeniu wejścia", || {
        controller.status().state == "error"
    });
    wait_until("zwolnione gniazdo", || !controller.is_live());

    controller.set_translation_paused(true);
    assert!(
        !controller.translation_paused(),
        "pauza po zamknięciu jest ignorowana"
    );
    loud.store(false, Ordering::SeqCst);
    silent.store(false, Ordering::SeqCst);
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("ponowny start");
    assert!(!controller.translation_paused());
    wait_until("głośne wyjście po ponownym starcie", || {
        loud.load(Ordering::SeqCst)
    });
    assert!(
        !silent.load(Ordering::SeqCst),
        "ponowienie nie może nadawać ciszy"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn looking_at_another_mode_does_not_stop_the_engines_of_a_live_local_broadcast() {
    let controller = controller();
    install_engine(&controller, test_engine(41_056, 60));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    controller.leave_local_mode();
    assert!(controller.local_engines_running(), "transmisja trwa");
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    controller.leave_local_mode();
    assert!(!controller.local_engines_running(), "po transmisji");
}

#[test]
fn leaving_local_mode_stops_the_engines_of_an_online_broadcast() {
    let controller = controller();
    install_engine(&controller, test_engine(41_057, 60));
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("transmisja trwa", || controller.status().state == "live");
    controller.leave_local_mode();
    assert!(
        !controller.local_engines_running(),
        "transmisja online nie używa silników lokalnych"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn pausing_a_running_broadcast_takes_effect_at_once() {
    let loud = Arc::new(AtomicBool::new(false));
    let silent = Arc::new(AtomicBool::new(false));
    let controller = controller_with(Backends {
        encoder: {
            let (loud, silent) = (Arc::clone(&loud), Arc::clone(&silent));
            Arc::new(move || {
                Ok(Box::new(SilenceProbe {
                    loud: Arc::clone(&loud),
                    silent: Arc::clone(&silent),
                }) as Box<dyn Mp3Encoder + Send>)
            })
        },
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    wait_until("głos przed pauzą", || loud.load(Ordering::SeqCst));
    assert!(!silent.load(Ordering::SeqCst), "przed pauzą nie ma ciszy");

    controller.set_translation_paused(true);
    assert!(controller.translation_paused());
    wait_until("cisza po pauzie", || silent.load(Ordering::SeqCst));
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn warning_shows_while_the_output_fails_and_disappears_after_recovery() {
    let failures = Arc::new(AtomicUsize::new(3));
    let (warning_tx, warning_rx) = channel::<()>();
    let warning_seen = Arc::new(Mutex::new(warning_rx));
    let controller = controller_with(Backends {
        encoder: {
            let failures = Arc::clone(&failures);
            let warning_seen = Arc::clone(&warning_seen);
            Arc::new(move || {
                Ok(Box::new(FailingEncoder {
                    failures: Arc::clone(&failures),
                    warning_seen: Some(Arc::clone(&warning_seen)),
                    waited: false,
                }) as Box<dyn Mp3Encoder + Send>)
            })
        },
        ..Fixture::default().backends()
    });
    let status = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    assert_eq!(status.warning, None);

    wait_until("ostrzeżenie o wyjściu", || {
        controller.status().warning.is_some()
    });
    let during = controller.status();
    assert_eq!(
        during.state, "live",
        "ostrzeżenie nie zatrzymuje transmisji"
    );
    assert!(
        during
            .warning
            .as_deref()
            .is_some_and(|text| text.contains("test")),
        "{during:?}"
    );

    // Ostrzeżenie odczytane: pierwsza udana porcja może teraz zdjąć ostrzeżenie.
    warning_tx.send(()).expect("potwierdzenie ostrzeżenia");
    drop(warning_tx); // kolejne odczyty w enkoderze nie czekają już nigdy
    wait_until("ostrzeżenie znika po odzyskaniu", || {
        controller.status().warning.is_none()
    });
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_source_that_ends_without_stop_becomes_an_error_and_frees_the_slot() {
    let controller = controller_with(Backends {
        source: Arc::new(|_device: Option<String>, _rate: u32| {
            Ok(Box::new(DyingSource { reads: 0 }) as Box<dyn PcmSource>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");

    wait_until("stan błędu po zakończeniu wejścia", || {
        controller.status().state == "error"
    });
    let status = controller.status();
    assert!(
        status
            .error
            .as_deref()
            .is_some_and(|text| text.contains("odłączone")),
        "{status:?}"
    );
    assert_eq!(status.tunnel_url, None);
    wait_until("zwolnione gniazdo", || !controller.is_live());
}

/// Mikrofon, który test odłącza flagą; martwy strumień wraca dopiero po ponownym otwarciu.
struct LooseMicrophone {
    tone: PacedTone,
    unplugged: Arc<AtomicBool>,
    dead: bool,
}

impl PcmSource for LooseMicrophone {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.dead |= self.unplugged.load(Ordering::SeqCst);
        if self.dead {
            return Vec::new();
        }
        self.tone.read(max)
    }

    fn error(&self) -> Option<String> {
        self.dead
            .then(|| "Urządzenie audio zostało odłączone.".to_string())
    }

    fn can_reopen(&self) -> bool {
        true
    }

    fn reopen(&mut self) -> Reopen {
        self.dead = self.unplugged.load(Ordering::SeqCst);
        if self.dead {
            Reopen::Failed
        } else {
            Reopen::Opened
        }
    }
}

/// Utrata mikrofonu (#957): okno ostrzega, a transmisja, tunel i adres zostają.
#[test]
fn a_lost_microphone_warns_and_keeps_the_broadcast_and_its_address() {
    let fixture = Fixture::default();
    let unplugged = Arc::new(AtomicBool::new(false));
    let cable = Arc::clone(&unplugged);
    let controller = controller_with(Backends {
        source: Arc::new(move |_device: Option<String>, _rate: u32| {
            Ok(Box::new(LooseMicrophone {
                tone: PacedTone::default(),
                unplugged: Arc::clone(&cable),
                dead: false,
            }) as Box<dyn PcmSource>)
        }),
        ..fixture.backends()
    });
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    unplugged.store(true, Ordering::SeqCst);
    wait_until("ostrzeżenie o mikrofonie", || {
        controller.status().warning.as_deref()
            == Some("Mikrofon odłączony. Podłącz go, transmisja czeka.")
    });
    let waiting = controller.status();
    assert_eq!(waiting.state, "live");
    assert_eq!(waiting.tunnel_url, started.tunnel_url);
    unplugged.store(false, Ordering::SeqCst);
    wait_until("powrót mikrofonu", || {
        controller.status().warning.is_none()
    });
    let back = controller.status();
    assert_eq!(back.state, "live");
    assert_eq!(back.tunnel_url, started.tunnel_url);
    assert_eq!(fixture.tunnels_started.load(Ordering::SeqCst), 1);
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn distribution_switch_during_a_broadcast_replaces_the_output_and_keeps_the_engines() {
    let fixture = Fixture::default();
    let controller = controller_with(Backends {
        source: Arc::new(|_device: Option<String>, _rate: u32| {
            Ok(Box::new(ScriptedSource {
                data: utterance(),
                position: 0,
            }) as Box<dyn PcmSource>)
        }),
        ..fixture.backends()
    });
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    let (ingest, _received) = fake_ingest();
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Server,
        server_url: Some(ingest),
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    controller
        .start(Distribution::Server, None, &settings)
        .expect("start");
    wait_until("tekst z silnika", || {
        controller.preview().translated_text == "Zdrowaś Mario"
    });

    let switched = controller
        .switch_distribution(Distribution::Tunnel, &settings)
        .expect("zmiana trybu w trakcie transmisji");
    assert_eq!(switched.mode, Distribution::Tunnel);
    assert_eq!(switched.state, "live");
    assert!(switched.tunnel_url.is_some(), "{switched:?}");
    assert_eq!(
        fixture.engines_built.load(Ordering::SeqCst),
        1,
        "silniki nie mogą być budowane od nowa przy zmianie wyjścia"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn switching_distribution_without_a_broadcast_only_remembers_the_mode() {
    let controller = controller();
    let status = controller
        .switch_distribution(Distribution::Tunnel, &tunnel_voice_settings())
        .expect("zmiana bez transmisji");
    assert_eq!(status.mode, Distribution::Tunnel);
    assert_eq!(status.state, "stopped");
    assert_eq!(status.tunnel_url, None);
}

#[test]
fn no_secret_reaches_status_preview_errors_or_debug_text() {
    let token = "tajny-token-661";
    let gemini = "tajny-klucz-gemini-661";
    let (ingest, _received) = fake_ingest();
    let controller = controller();
    controller
        .set_secret(BROADCASTER_TOKEN, token)
        .expect("token");
    controller
        .set_secret("gemini_api_key", gemini)
        .expect("klucz");

    let status = controller
        .start(Distribution::Server, None, &server_voice_settings(&ingest))
        .expect("start");
    wait_until("pierwsza porcja audio", || {
        controller.preview().sent > 0 || controller.preview().failed > 0
    });
    let texts = [
        serde_json::to_string(&status).expect("json"),
        format!("{status:?}"),
        serde_json::to_string(&controller.status()).expect("json"),
        format!("{:?}", controller.preview()),
        format!("{:?}", controller.status()),
        format!("{:?}", controller.secret_store_info()),
    ];
    for text in texts {
        assert!(!text.contains(token), "token w tekście: {text}");
        assert!(!text.contains(gemini), "klucz w tekście: {text}");
    }
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_dead_local_engine_is_named_in_the_warning() {
    use broadcaster::local_adapters::{EngineCommand, WaitPolicy};
    let controller = controller();
    let (binary, args) = if cfg!(windows) {
        ("cmd", vec!["/C", "exit", "0"])
    } else {
        ("/bin/sh", vec!["-c", "exit 0"])
    };
    let engines = LocalEngines::launch(
        vec![EngineCommand {
            name: "mt",
            binary: binary.into(),
            args: args.into_iter().map(String::from).collect(),
            port: 41_019,
        }],
        WaitPolicy::default(),
        &AtomicBool::new(false),
        &mut |process, _, _| {
            while process.is_running() {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(())
        },
    )
    .expect("silnik testowy");
    let cancel = controller.engine_start_cancel();
    controller
        .install_local_engines(engines, &cancel)
        .expect("zapisanie silnika");

    let warning = controller
        .local_engine_warning()
        .expect("ostrzeżenie o martwym silniku");
    assert!(warning.contains("tłumaczenia"), "{warning}");
}

#[test]
fn level_to_ratio_maps_silence_and_loud_levels_to_the_meter() {
    assert_eq!(level_to_ratio(f32::NEG_INFINITY), 0.0);
    assert_eq!(level_to_ratio(f32::NAN), 0.0);
    assert_eq!(level_to_ratio(0.0), 1.0);
    assert!((level_to_ratio(-30.0) - 0.5).abs() < 1e-6);
}

/// Silnik testowy: proces systemowy żyjący `seconds` sekund na podanym porcie.
pub(crate) fn test_engine(port: u16, seconds: u32) -> LocalEngines {
    use broadcaster::local_adapters::{EngineCommand, WaitPolicy};
    let (binary, args) = if cfg!(windows) {
        (
            "cmd",
            vec![
                "/C".to_string(),
                format!("ping -n {} 127.0.0.1 >NUL", seconds + 1),
            ],
        )
    } else {
        ("sh", vec!["-c".to_string(), format!("sleep {seconds}")])
    };
    LocalEngines::launch(
        vec![EngineCommand {
            name: "mt",
            binary: binary.into(),
            args,
            port,
        }],
        WaitPolicy::default(),
        &AtomicBool::new(false),
        &mut |_, _, _| Ok(()),
    )
    .expect("silnik testowy")
}

/// Instaluje silniki testowe w kontrolerze.
pub(crate) fn install_engine(controller: &BroadcastController, engines: LocalEngines) {
    let cancel = controller.engine_start_cancel();
    controller
        .install_local_engines(engines, &cancel)
        .expect("zapisanie silnika");
}

#[test]
fn a_dead_tunnel_is_reported_in_the_status_warning_and_the_broadcast_stays_live() {
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    assert_eq!(started.warning, None);

    lose_tunnel_for_good(&fixture);
    wait_until("koniec prób", || {
        controller.status().warning.as_deref() == Some(TUNNEL_DEAD)
    });
    let status = controller.status();
    assert_eq!(
        status.state, "live",
        "martwy tunel nie zatrzymuje transmisji"
    );
    assert_eq!(status.warning.as_deref(), Some(TUNNEL_DEAD));
    assert_eq!(status.tunnel_url, None, "martwego adresu nie pokazujemy");

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn accept_failure_warns_but_the_broadcast_stays_live_and_chunks_are_not_failures() {
    let script = utterance();
    let controller = controller_with(Backends {
        source: Arc::new(move |_device: Option<String>, _rate: u32| {
            Ok(Box::new(ScriptedSource {
                data: script.clone(),
                position: 0,
            }) as Box<dyn PcmSource>)
        }),
        ..Fixture::default().backends()
    });
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    assert_eq!(started.warning, None);
    let server = {
        let session = lock(&controller.session);
        Arc::clone(
            &session
                .output
                .as_ref()
                .and_then(|output| output.tunnel.as_ref())
                .expect("tunel")
                .server,
        )
    };

    // Trwała awaria accept: nowi słuchacze nie dołączą, ale transmisja trwa.
    server.force_accept_failing_for_test(true);
    wait_until("ostrzeżenie o słuchaczach", || {
        controller.status().warning.is_some()
    });
    let status = controller.status();
    assert_eq!(
        status.state, "live",
        "ostrzeżenie nie zatrzymuje transmisji"
    );
    assert_eq!(status.warning.as_deref(), Some(TUNNEL_ACCEPT_FAILING));

    // Dostarczone porcje liczą się jako wysłane, nie jako błędy.
    wait_until("dostarczone porcje", || controller.preview().sent > 0);
    assert_eq!(
        controller.preview().failed,
        0,
        "dostarczona porcja nie jest błędem"
    );

    // Odzyskanie: ostrzeżenie znika, transmisja dalej trwa.
    server.force_accept_failing_for_test(false);
    wait_until("ostrzeżenie znika", || {
        controller.status().warning.is_none()
    });
    assert_eq!(controller.status().state, "live");

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn an_output_error_wins_over_a_stale_accept_failure() {
    let controller = controller_with(Backends {
        encoder: Arc::new(|| {
            Ok(Box::new(FailingEncoder {
                failures: Arc::new(AtomicUsize::new(usize::MAX)),
                warning_seen: None,
                waited: false,
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    let server = {
        let session = lock(&controller.session);
        Arc::clone(
            &session
                .output
                .as_ref()
                .and_then(|output| output.tunnel.as_ref())
                .expect("tunel")
                .server,
        )
    };

    // Flaga accept bez nowego nasłuchu może być nieświeża: nie może zasłonić
    // błędu wyjścia, który widać w bieżącej migawce.
    server.force_accept_failing_for_test(true);
    wait_until("błąd wyjścia", || output_error_visible(&controller));

    let status = controller.status();
    assert_eq!(status.state, "live");
    assert!(
        status
            .warning
            .as_deref()
            .is_some_and(|warning| warning.contains("test")),
        "błąd wyjścia jest ważniejszy od nieświeżej awarii accept: {status:?}"
    );

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn switching_the_distribution_installs_the_new_output_and_frees_the_old_tunnel() {
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    assert!(started.tunnel_url.is_some());
    assert_eq!(fixture.tunnels_started.load(Ordering::SeqCst), 1);

    let (ingest, received) = fake_ingest();
    let switched = controller
        .switch_distribution(Distribution::Server, &server_voice_settings(&ingest))
        .expect("zmiana trybu w trakcie transmisji");
    assert_eq!(switched.mode, Distribution::Server);
    assert_eq!(switched.state, "live");
    assert_eq!(switched.tunnel_url, None);

    // Nowe wyjście naprawdę nadaje, a stary tunel został zwolniony.
    wait_until("audio w nowym wyjściu", || {
        contains(&lock(&received), b"mp3:")
    });
    wait_until("stary tunel zwolniony", || {
        fixture.tunnels_dropped.load(Ordering::SeqCst) == 1
    });
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn switching_to_the_same_mode_while_live_changes_nothing() {
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");

    let switched = controller
        .switch_distribution(Distribution::Tunnel, &tunnel_voice_settings())
        .expect("ten sam tryb");
    assert_eq!(switched.state, "live");
    assert_eq!(switched.tunnel_url, started.tunnel_url);
    assert_eq!(
        fixture.tunnels_started.load(Ordering::SeqCst),
        1,
        "drugi tunel nie może powstać"
    );
    assert_eq!(fixture.tunnels_dropped.load(Ordering::SeqCst), 0);

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn switching_without_required_settings_leaves_the_working_output() {
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    let started = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    let (ingest, _received) = fake_ingest();

    // Brak tokenu nadawcy.
    let error = controller
        .switch_distribution(Distribution::Server, &server_voice_settings(&ingest))
        .unwrap_err();
    assert!(error.contains("token nadawcy"), "{error}");

    // Brak adresu serwera (token już jest).
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    let no_address = Settings {
        server_url: None,
        ..server_voice_settings(&ingest)
    };
    let error = controller
        .switch_distribution(Distribution::Server, &no_address)
        .unwrap_err();
    assert!(error.contains("adres serwera"), "{error}");

    let status = controller.status();
    assert_eq!(status.state, "live");
    assert_eq!(status.mode, Distribution::Tunnel);
    assert_eq!(status.tunnel_url, started.tunnel_url);
    assert_eq!(
        fixture.tunnels_dropped.load(Ordering::SeqCst),
        0,
        "działający tunel nie może zginąć przy nieudanej zmianie"
    );

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn stop_does_not_block_settings_while_the_teardown_runs() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let controller = controller_with(Backends {
        encoder: Arc::new(move || {
            Ok(Box::new(BlockingEncoder {
                release: Arc::clone(&release),
                entered: Arc::clone(&entered),
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("wyjście weszło w kodowanie");

    controller.stop();
    assert!(controller.is_live(), "zamknięcie jeszcze trwa");
    assert!(
        !controller.is_broadcasting(),
        "po Stop ustawienia nie są już zablokowane"
    );

    drop(release_tx);
    wait_until("zamknięcie w tle", || !controller.is_live());
}

#[test]
fn stop_sets_the_retire_flag_of_the_output() {
    let controller = controller();
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    let (ingest, _received) = fake_ingest();
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    // Po zmianie trybu wyjście ma własną flagę, niezależną od flagi anulowania startu.
    controller
        .switch_distribution(Distribution::Server, &server_voice_settings(&ingest))
        .expect("zmiana trybu");
    let retire = {
        let session = lock(&controller.session);
        Arc::clone(&session.output.as_ref().expect("wyjście").retire)
    };
    assert!(!retire.load(Ordering::SeqCst));

    controller.stop();
    assert!(
        retire.load(Ordering::SeqCst),
        "Stop musi wyłączyć bieżące wyjście"
    );
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn stop_interrupts_the_server_reconnect_backoff() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port testowy");
    let url = format!("http://{}", listener.local_addr().expect("adres"));
    let broken = Arc::new(Mutex::new(None::<Instant>));
    {
        let broken = Arc::clone(&broken);
        std::thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                match stream.read(&mut byte) {
                    Ok(1) => head.push(byte[0]),
                    _ => return,
                }
            }
            let _ = stream.write_all(b"HTTP/1.0 200 OK\r\n\r\n");
            // Najpierw zamykamy nasłuch: ponowne łączenie nie może zawisnąć na kolejce.
            drop(listener);
            let _ = stream.read(&mut [0u8; 64]);
            *lock(&broken) = Some(Instant::now());
            drop(stream);
        });
    }
    let controller = controller();
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    controller
        .start(Distribution::Server, None, &server_voice_settings(&url))
        .expect("start");
    wait_until("zerwane połączenie", || lock(&broken).is_some());
    // Bez anulowania backoff rośnie już do kilku sekund.
    std::thread::sleep(Duration::from_millis(2_500));

    let began = Instant::now();
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    let elapsed = began.elapsed();
    assert!(
        elapsed < Duration::from_secs(2),
        "Stop czekał na backoff {elapsed:?}"
    );
}

#[test]
fn switching_distribution_while_connecting_is_refused() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let fixture = Fixture::default();
    let base = fixture.backends();
    let controller = Arc::new(controller_with(Backends {
        tunnel: Arc::new(
            move |explicit: Option<&Path>, local_url: &str, cancel: &AtomicBool| {
                let _ = lock(&entered).send(());
                let _ = lock(&release).recv();
                (base.tunnel)(explicit, local_url, cancel)
            },
        ),
        ..fixture.backends()
    }));
    let starter = {
        let controller = Arc::clone(&controller);
        std::thread::spawn(move || {
            controller.start(Distribution::Tunnel, None, &tunnel_voice_settings())
        })
    };
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("start doszedł do tunelu");
    assert_eq!(controller.status().state, "connecting");

    let error = controller
        .switch_distribution(
            Distribution::Server,
            &server_voice_settings("http://127.0.0.1:9"),
        )
        .unwrap_err();
    assert!(error.contains("uruchamia"), "{error}");

    controller.stop();
    drop(release_tx);
    assert!(starter.join().expect("wątek startu").is_err());
    wait_until("zwolnione gniazdo", || !controller.is_live());
}

#[test]
fn stop_then_start_does_not_wait_for_the_old_start() {
    let (entered_tx, entered_rx) = channel::<()>();
    let entered = Mutex::new(entered_tx);
    let first = Arc::new(AtomicBool::new(false));
    let controller = Arc::new(controller_with(Backends {
        tunnel: {
            let first = Arc::clone(&first);
            Arc::new(
                move |_explicit: Option<&Path>, local_url: &str, cancel: &AtomicBool| {
                    if !first.swap(true, Ordering::SeqCst) {
                        let _ = lock(&entered).send(());
                        let deadline = Instant::now() + Duration::from_secs(20);
                        while !cancel.load(Ordering::SeqCst) && Instant::now() < deadline {
                            std::thread::sleep(Duration::from_millis(20));
                        }
                        return Err("test: start tunelu przerwany".to_string());
                    }
                    Ok(Box::new(LocalTunnel {
                        url: local_url.to_string(),
                        dropped: Arc::default(),
                        running: Arc::new(AtomicBool::new(true)),
                    }) as Box<dyn TunnelProcess>)
                },
            )
        },
        ..Fixture::default().backends()
    }));
    let starter = {
        let controller = Arc::clone(&controller);
        std::thread::spawn(move || {
            controller.start(Distribution::Tunnel, None, &tunnel_voice_settings())
        })
    };
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("start doszedł do tunelu");
    controller.stop();

    let began = Instant::now();
    let status = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start po Stop");
    assert_eq!(status.state, "live");
    assert!(
        began.elapsed() < Duration::from_secs(5),
        "start czekał na stary start {:?}",
        began.elapsed()
    );

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    assert!(
        starter.join().expect("wątek startu").is_err(),
        "stary start miał zostać przerwany"
    );
}

#[test]
fn a_living_engine_with_a_closed_port_is_not_a_warning() {
    let controller = controller();
    install_engine(&controller, test_engine(41_026, 60));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    let status = controller.status();
    assert_eq!(status.warning, None, "{status:?}");
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_dead_local_engine_is_reported_in_the_status_warning() {
    let controller = controller();
    install_engine(&controller, test_engine(41_027, 2));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("silnik zakończony", || {
        lock(&controller.local_engines)
            .as_mut()
            .is_some_and(|engines| !engines.all_running())
    });

    let status = controller.status();
    assert_eq!(status.state, "live");
    assert!(
        status
            .warning
            .as_deref()
            .is_some_and(|warning| warning.contains("tłumaczenia")),
        "{status:?}"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn stop_is_fast_while_status_polls_a_dead_engine() {
    let controller = Arc::new(controller());
    install_engine(&controller, test_engine(41_028, 2));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("silnik zakończony", || {
        lock(&controller.local_engines)
            .as_mut()
            .is_some_and(|engines| !engines.all_running())
    });

    let run = Arc::new(AtomicBool::new(true));
    let poller = {
        let controller = Arc::clone(&controller);
        let run = Arc::clone(&run);
        std::thread::spawn(move || {
            while run.load(Ordering::SeqCst) {
                let _ = controller.status();
            }
        })
    };
    std::thread::sleep(Duration::from_millis(20));

    let began = Instant::now();
    controller.stop();
    let elapsed = began.elapsed();
    run.store(false, Ordering::SeqCst);
    poller.join().expect("wątek odpytywania");
    assert!(
        elapsed < Duration::from_millis(200),
        "Stop trwał {elapsed:?} podczas odpytywania stanu"
    );
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn stop_releases_the_local_engines() {
    let controller = controller();
    install_engine(&controller, test_engine(41_030, 60));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    controller.stop();
    assert!(
        !controller.local_engines_running(),
        "Stop ma zwolnić silniki lokalne"
    );
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn stop_cancels_a_running_engine_start() {
    let controller = controller();
    let cancel = controller.engine_start_cancel();
    let waiter = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !cancel.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        cancel.load(Ordering::SeqCst)
    });
    controller.stop();
    assert!(
        waiter.join().expect("wątek startu silników"),
        "Stop nie anulował startu silników"
    );
}

#[test]
fn shutdown_stops_the_local_engines() {
    let controller = controller();
    install_engine(&controller, test_engine(41_031, 60));
    controller.shutdown();
    assert!(
        !controller.local_engines_running(),
        "zamknięcie aplikacji ma zatrzymać silniki"
    );
}

#[test]
fn shutdown_waits_for_the_teardown_of_a_stopped_broadcast() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let controller = controller_with(Backends {
        encoder: Arc::new(move || {
            Ok(Box::new(BlockingEncoder {
                release: Arc::clone(&release),
                entered: Arc::clone(&entered),
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("wyjście weszło w kodowanie");
    controller.stop();
    assert!(controller.is_live(), "zamknięcie jeszcze trwa");

    let releaser = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        drop(release_tx);
    });
    controller.shutdown();
    assert!(
        !controller.is_live(),
        "shutdown musi doczekać zamknięcia transmisji"
    );
    releaser.join().expect("wątek zwalniający");
}

#[test]
fn a_microphone_that_does_not_open_in_time_ends_in_error_and_the_next_start_works() {
    let slow = Arc::new(AtomicBool::new(true));
    let slow_in = Arc::clone(&slow);
    let controller = controller_with(Backends {
        source: Arc::new(move |_device: Option<String>, _rate: u32| {
            if slow_in.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_secs(13));
                return Err("spóźnione otwarcie".to_string());
            }
            Ok(Box::new(PacedTone::default()) as Box<dyn PcmSource>)
        }),
        source_open_timeout: Duration::from_millis(100),
        ..Fixture::default().backends()
    });

    let error = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .unwrap_err();
    assert_eq!(error, "Mikrofon nie odpowiada. Wybierz inne wejście audio.");
    let status = controller.status();
    assert_eq!(status.state, "error", "{status:?}");
    assert_eq!(status.error.as_deref(), Some(error.as_str()));

    slow.store(false, Ordering::SeqCst);
    let second = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start po limicie otwarcia mikrofonu");
    assert_eq!(second.state, "live");
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

/// Tłumacz zawodzący trzy razy, potem działający.
struct RwFlaky(Arc<AtomicUsize>);

impl Translator for RwFlaky {
    fn translate(&mut self, _text: &str, _from: &str, _to: &str) -> Result<String, EngineError> {
        if self.0.fetch_add(1, Ordering::SeqCst) < 3 {
            return Err(EngineError::Failed("test".into()));
        }
        Ok("Zdrowaś Mario".into())
    }
}

#[test]
fn a_dead_tunnel_warning_wins_over_a_recovered_engine_error() {
    let calls = Arc::new(AtomicUsize::new(0));
    let fixture = Fixture::default();
    let controller = controller_with(Backends {
        source: Arc::new(|_device: Option<String>, _rate: u32| {
            let mut data = Vec::new();
            for _ in 0..12 {
                data.extend(utterance());
            }
            Ok(Box::new(ScriptedSource { data, position: 0 }) as Box<dyn PcmSource>)
        }),
        engines: Some({
            let calls = Arc::clone(&calls);
            Arc::new(move || {
                Ok(Engines {
                    mode: Mode::Local,
                    stt: Box::new(FakeStt),
                    translator: Box::new(RwFlaky(Arc::clone(&calls))),
                    tts: Box::new(FakeTts),
                })
            })
        }),
        ..fixture.backends()
    });
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("udana wypowiedź po błędach silnika", || {
        controller.preview().translated_text == "Zdrowaś Mario" && calls.load(Ordering::SeqCst) >= 5
    });

    lose_tunnel_for_good(&fixture);
    wait_until("ostrzeżenie o martwym tunelu", || {
        controller.status().warning.as_deref() == Some(TUNNEL_DEAD)
    });
}

/// Wejście, które nic nie podaje (mikrofon milczy).
struct RwMute;

impl PcmSource for RwMute {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

#[test]
fn a_dead_tunnel_warning_wins_over_a_silent_microphone_warning() {
    let fixture = Fixture::default();
    let controller = controller_with(Backends {
        source: Arc::new(|_device: Option<String>, _rate: u32| {
            Ok(Box::new(RwMute) as Box<dyn PcmSource>)
        }),
        ..fixture.backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    wait_until("ostrzeżenie o milczącym wejściu", || {
        controller.status().warning.is_some()
    });

    lose_tunnel_for_good(&fixture);
    wait_until("ostrzeżenie o martwym tunelu", || {
        controller.status().warning.as_deref() == Some(TUNNEL_DEAD)
    });
    controller.stop();
}

#[test]
fn an_output_error_wins_over_a_dead_local_engine_that_restarts_itself() {
    let controller = controller_with(Backends {
        encoder: Arc::new(|| {
            Ok(Box::new(FailingEncoder {
                failures: Arc::new(AtomicUsize::new(usize::MAX)),
                warning_seen: None,
                waited: false,
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..Fixture::default().backends()
    });
    install_engine(&controller, test_engine(41_029, 2));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    wait_until("martwy silnik i błąd wyjścia", || {
        let engine_dead = lock(&controller.local_engines)
            .as_mut()
            .is_some_and(|engines| !engines.all_running());
        engine_dead && output_error_visible(&controller)
    });

    let status = controller.status();
    assert_eq!(status.state, "live");
    assert!(
        status
            .warning
            .as_deref()
            .is_some_and(|warning| !warning.contains("tłumaczenia")),
        "błąd wyjścia jest ważniejszy od silnika, który wznowi się sam: {status:?}"
    );
    assert!(controller.local_engines_ready());
    assert!(
        lock(&controller.local_engines).is_some(),
        "ponowny wybór trybu lokalnego nie zatrzymuje silników w trakcie transmisji"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

/// Enkoder blokujący pierwszą porcję; po zwolnieniu notuje, czy przyszła mowa.
struct PauseProbeEncoder {
    calls: Arc<AtomicUsize>,
    entered: Arc<Mutex<Sender<()>>>,
    release: Arc<Mutex<Receiver<()>>>,
    released: Arc<AtomicBool>,
    loud_after_release: Arc<AtomicBool>,
}

impl Mp3Encoder for PauseProbeEncoder {
    fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>, SinkError> {
        let call = self.calls.fetch_add(1, Ordering::SeqCst);
        if call == 0 {
            let _ = lock(&self.entered).send(());
            let _ = lock(&self.release).recv();
            self.released.store(true, Ordering::SeqCst);
        } else if self.released.load(Ordering::SeqCst) && pcm.iter().any(|sample| *sample != 0.0) {
            self.loud_after_release.store(true, Ordering::SeqCst);
        }
        FakeEncoder.encode(pcm)
    }
}

/// Źródło tonu o skończonej długości; po wyczerpaniu czeka, aż test zwolni `hold`.
struct HeldToneSource {
    data: Vec<f32>,
    position: usize,
    reads: Arc<AtomicUsize>,
    hold: Arc<AtomicBool>,
}

impl PcmSource for HeldToneSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let end = (self.position + max.min(2400)).min(self.data.len());
        let samples = self.data[self.position..end].to_vec();
        self.position = end;
        if samples.is_empty() {
            while self.hold.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Zwalnia `hold` także przy panice testu, żeby zamknięcie transmisji nie zawisło.
struct HoldGuard(Arc<AtomicBool>);

impl Drop for HoldGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[test]
fn pausing_and_resuming_while_the_encoder_is_blocked_discards_the_old_speech() {
    let calls = Arc::new(AtomicUsize::new(0));
    let reads = Arc::new(AtomicUsize::new(0));
    let hold = Arc::new(AtomicBool::new(true));
    let _hold_guard = HoldGuard(Arc::clone(&hold));
    let released = Arc::new(AtomicBool::new(false));
    let loud_after_release = Arc::new(AtomicBool::new(false));
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let controller = controller_with(Backends {
        source: {
            let reads = Arc::clone(&reads);
            let hold = Arc::clone(&hold);
            Arc::new(move |_device: Option<String>, _rate: u32| {
                Ok(Box::new(HeldToneSource {
                    data: tone(0.3, 6 * 2400),
                    position: 0,
                    reads: Arc::clone(&reads),
                    hold: Arc::clone(&hold),
                }) as Box<dyn PcmSource>)
            })
        },
        encoder: {
            let calls = Arc::clone(&calls);
            let released = Arc::clone(&released);
            let loud_after_release = Arc::clone(&loud_after_release);
            let entered = Arc::clone(&entered);
            let release = Arc::clone(&release);
            Arc::new(move || {
                Ok(Box::new(PauseProbeEncoder {
                    calls: Arc::clone(&calls),
                    entered: Arc::clone(&entered),
                    release: Arc::clone(&release),
                    released: Arc::clone(&released),
                    loud_after_release: Arc::clone(&loud_after_release),
                }) as Box<dyn Mp3Encoder + Send>)
            })
        },
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("pierwsza porcja w enkoderze");
    wait_until("trzy porcje wejścia w kolejce", || {
        reads.load(Ordering::SeqCst) >= 7
    });

    controller.set_translation_paused(true);
    controller.set_translation_paused(false);
    release_tx.send(()).expect("zwolnienie enkodera");
    wait_until("kolejne porcje wyjścia", || {
        calls.load(Ordering::SeqCst) >= 3
    });
    assert!(
        !loud_after_release.load(Ordering::SeqCst),
        "mowa sprzed pauzy nie może być wysłana po wznowieniu"
    );

    hold.store(false, Ordering::SeqCst);
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn only_the_interpreter_voice_is_captured_at_the_listener_rate() {
    for (translation, expected) in [
        (TranslationMode::Voice, 24_000),
        (TranslationMode::MachineOnline, 16_000),
    ] {
        let rates = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&rates);
        let controller = controller_with(Backends {
            source: Arc::new(move |_device: Option<String>, rate: u32| {
                lock(&seen).push(rate);
                Ok(Box::new(PacedTone::default()) as Box<dyn PcmSource>)
            }),
            ..Fixture::default().backends()
        });
        controller
            .set_secret("gemini_api_key", "klucz-testowy")
            .expect("klucz");
        let settings = Settings {
            translation,
            online: OnlineStages {
                preset: OnlinePreset::Gemini,
                ..OnlineStages::default()
            },
            ..tunnel_voice_settings()
        };
        controller
            .start(Distribution::Tunnel, None, &settings)
            .expect("start");
        assert_eq!(*lock(&rates), [expected], "{translation:?}");
        controller.stop();
        wait_until("zamknięcie transmisji", || !controller.is_live());
    }
}

/// Znacznik procesu silnika unikalny w systemie: marker testu i PID procesu testowego.
///
/// Stała szerokość (marker, kropka i dziesięć cyfr PID) sprawia, że znacznik
/// jednego procesu nie jest prefiksem ani sufiksem innego. `Start-Sleep -Seconds`
/// w PowerShell 5.1 przyjmuje Int32: ułamek jest akceptowany, ale zaokrąglany,
/// a znacznik służy tylko do odnalezienia procesu w systemie; `sleep` na Unixie
/// przyjmuje ułamek bez zaokrąglania.
fn unique_marker(marker: &str) -> String {
    format!("{marker}.{:010}", std::process::id())
}

/// Silnik testowy: długo żyjący proces systemowy, rozpoznawalny po wierszu poleceń.
///
/// W odróżnieniu od [`test_engine`] proces jest uruchamiany wprost (bez `cmd`/`sh`),
/// więc zabicie uchwytu naprawdę kończy proces i test może to sprawdzić w systemie.
fn long_lived_engine(marker: &str) -> LocalEngines {
    use broadcaster::local_adapters::{EngineCommand, WaitPolicy};
    let marker = unique_marker(marker);
    let (binary, args): (&str, Vec<String>) = if cfg!(windows) {
        (
            "powershell",
            vec![
                "-NoProfile".into(),
                "-Command".into(),
                format!("Start-Sleep -Seconds {marker}"),
            ],
        )
    } else {
        ("sleep", vec![marker])
    };
    LocalEngines::launch(
        vec![EngineCommand {
            name: "mt",
            binary: binary.into(),
            args,
            port: 41_055,
        }],
        WaitPolicy::default(),
        &AtomicBool::new(false),
        &mut |_, _, _| Ok(()),
    )
    .expect("silnik testowy")
}

/// Ile procesów silnika testowego o danym znaczniku nadal żyje (pyta system, nie gniazdo).
fn engine_alive(marker: &str) -> usize {
    let marker = unique_marker(marker);
    #[cfg(windows)]
    {
        // Bez $PID: własne zapytanie ma w wierszu poleceń ten sam filtr.
        let script = format!(
            "@(Get-CimInstance Win32_Process -Filter \"Name='POWERSHELL.EXE'\" | \
             Where-Object {{ $_.ProcessId -ne $PID -and \
             $_.CommandLine -like '*-Seconds {marker}*' }}).Count"
        );
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .output()
            .expect("powershell");
        String::from_utf8_lossy(&out.stdout)
            .trim()
            .parse()
            .expect("liczba procesów silnika")
    }
    #[cfg(not(windows))]
    {
        let out = std::process::Command::new("ps")
            .args(["-axo", "args"])
            .output()
            .expect("ps");
        let needle = format!("sleep {marker}");
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter(|line| line.trim_end().ends_with(&needle))
            .count()
    }
}

/// Starter tunelu: trwa `secs`, chyba że flaga anulowania przerwie go wcześniej.
fn slow_tunnel_starter(
    fixture: &Fixture,
    secs: u64,
    entered: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
) -> Backends {
    let base = fixture.backends();
    Backends {
        tunnel: Arc::new(
            move |explicit: Option<&Path>, url: &str, cancel: &AtomicBool| {
                entered.store(true, Ordering::SeqCst);
                let end = Instant::now() + Duration::from_secs(secs);
                while Instant::now() < end {
                    if cancel.load(Ordering::SeqCst) {
                        // Chwila między anulowaniem a jego zgłoszeniem: shutdown musi
                        // doczekać końca wątku, a nie tylko samej flagi anulowania.
                        std::thread::sleep(Duration::from_millis(100));
                        cancelled.store(true, Ordering::SeqCst);
                        return Err("anulowano".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                (base.tunnel)(explicit, url, cancel)
            },
        ),
        ..fixture.backends()
    }
}

#[test]
fn shutdown_during_a_switch_cancels_the_pending_tunnel_start() {
    let fixture = Fixture::default();
    let entered = Arc::new(AtomicBool::new(false));
    let cancelled = Arc::new(AtomicBool::new(false));
    let controller = Arc::new(controller_with(slow_tunnel_starter(
        &fixture,
        8,
        Arc::clone(&entered),
        Arc::clone(&cancelled),
    )));
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    let (ingest, _received) = fake_ingest();
    controller
        .start(Distribution::Server, None, &server_voice_settings(&ingest))
        .expect("start");
    let switcher = {
        let controller = Arc::clone(&controller);
        std::thread::spawn(move || {
            controller
                .switch_distribution(Distribution::Tunnel, &tunnel_voice_settings())
                .map(|status| status.state)
        })
    };
    wait_until("zmiana trybu weszła w start tunelu", || {
        entered.load(Ordering::SeqCst)
    });
    controller.shutdown();
    // `shutdown` czeka na token zamknięcia, zwalniany dopiero po powrocie startera,
    // więc flaga ustawiona przed zwolnieniem tokenu to odczyt bez wyścigu.
    let waited = cancelled.load(Ordering::SeqCst);
    let result = switcher.join().expect("wątek zmiany trybu");
    assert!(
        cancelled.load(Ordering::SeqCst),
        "start tunelu nie dostał anulowania"
    );
    assert_eq!(
        fixture.tunnels_started.load(Ordering::SeqCst),
        0,
        "proces tunelu wystartował po zamknięciu"
    );
    assert!(waited, "shutdown nie doczekał zmiany trybu: {result:?}");
}

#[test]
fn shutdown_stops_the_engines_and_the_tunnel_before_joining_a_blocked_output() {
    let (entered_tx, entered_rx) = channel::<()>();
    let (release_tx, release_rx) = channel::<()>();
    let entered = Arc::new(Mutex::new(entered_tx));
    let release = Arc::new(Mutex::new(release_rx));
    let fixture = Fixture::default();
    let controller = controller_with(Backends {
        encoder: Arc::new(move || {
            Ok(Box::new(BlockingEncoder {
                release: Arc::clone(&release),
                entered: Arc::clone(&entered),
            }) as Box<dyn Mp3Encoder + Send>)
        }),
        ..fixture.backends()
    });
    install_engine(&controller, long_lived_engine("97"));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("wyjście weszło w kodowanie");

    let began = Instant::now();
    controller.shutdown();
    let elapsed = began.elapsed();
    let engines = engine_alive("97");
    let tunnels = fixture.tunnels_started.load(Ordering::SeqCst)
        - fixture.tunnels_dropped.load(Ordering::SeqCst);
    drop(release_tx);
    wait_until("koniec zamknięcia", || !controller.is_live());
    assert_eq!(
        (engines, tunnels),
        (0, 0),
        "po {elapsed:?}: żywe silniki={engines}, żywe tunele={tunnels}"
    );
}

#[test]
fn shutdown_kills_the_engines_while_the_server_send_is_blocked() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port testowy");
    let url = format!("http://{}", listener.local_addr().expect("adres"));
    // Serwer przyjmuje połączenie i nigdy nie odpowiada: wysyłka blokuje się do SERVER_TIMEOUT.
    let accepted = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&accepted);
    std::thread::spawn(move || {
        let mut kept = Vec::new();
        while let Ok((stream, _)) = listener.accept() {
            counter.fetch_add(1, Ordering::SeqCst);
            kept.push(stream);
        }
    });
    let controller = controller();
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    install_engine(&controller, long_lived_engine("98"));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        ..server_voice_settings(&url)
    };
    controller
        .start(Distribution::Server, None, &settings)
        .expect("start");
    wait_until("serwer przyjął połączenie", || {
        accepted.load(Ordering::SeqCst) > 0
    });

    let began = Instant::now();
    controller.shutdown();
    let elapsed = began.elapsed();
    let engines = engine_alive("98");
    assert_eq!(
        engines, 0,
        "po {elapsed:?} silnik nadal żyje, a shutdown już wrócił"
    );
}

#[test]
fn switching_away_from_a_reconnecting_server_unblocks_the_new_output_at_once() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("port testowy");
    let url = format!("http://{}", listener.local_addr().expect("adres"));
    let broken = Arc::new(Mutex::new(None::<Instant>));
    {
        let broken = Arc::clone(&broken);
        std::thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                match stream.read(&mut byte) {
                    Ok(1) => head.push(byte[0]),
                    _ => return,
                }
            }
            let _ = stream.write_all(b"HTTP/1.0 200 OK\r\n\r\n");
            // Najpierw zamykamy nasłuch: ponowne łączenie nie może zawisnąć na kolejce,
            // a kolejne próby zawodzą od razu i backoff rośnie w jednej wysyłce.
            drop(listener);
            let _ = stream.read(&mut [0u8; 64]);
            *lock(&broken) = Some(Instant::now());
            drop(stream);
        });
    }
    let fixture = Fixture::default();
    let controller = controller_with(fixture.backends());
    controller
        .set_secret(BROADCASTER_TOKEN, "token-testowy")
        .expect("token");
    controller
        .start(Distribution::Server, None, &server_voice_settings(&url))
        .expect("start");
    wait_until("zerwane połączenie", || lock(&broken).is_some());
    // Po 2,5 s backoff to już kilka sekund: bez zdjęcia starego wyjścia nowe
    // wyjście czeka na koniec jego wysyłki.
    std::thread::sleep(Duration::from_millis(2_500));

    let switched = controller
        .switch_distribution(Distribution::Tunnel, &tunnel_voice_settings())
        .expect("zmiana trybu w trakcie transmisji");
    let tunnel = switched.tunnel_url.expect("adres tunelu");
    let began = Instant::now();
    let bytes = read_stream(&tunnel, b"mp3:");
    let elapsed = began.elapsed();
    assert!(
        contains(&bytes, b"mp3:"),
        "nowe wyjście nie dostało dźwięku: {bytes:?}"
    );
    assert!(
        elapsed < Duration::from_secs(2),
        "nowe wyjście czekało na stare {elapsed:?}"
    );
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

/// Transmisja online z kluczem Gemini: usługi wskazują serwer lokalny.
fn start_online(preset: OnlinePreset, live: &TcpListener) -> BroadcastController {
    let address = live.local_addr().expect("adres");
    let controller = controller_with(Backends {
        engines: None,
        endpoints: Endpoints {
            gemini: Some(format!("http://{address}/rest")),
            gemini_live: Some(format!("ws://{address}/live")),
            ..Endpoints::default()
        },
        ..Fixture::default().backends()
    });
    controller
        .set_secret("gemini_api_key", GEMINI_TEST_KEY)
        .expect("klucz");
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    controller
}

const GEMINI_TEST_KEY: &str = "gemini-tajny-klucz-671";
const OPENROUTER_TEST_KEY: &str = "openrouter-tajny-klucz-672";

/// Transmisja online z kluczem OpenRouter: mowa na mowę przez lokalny serwer.
fn start_openrouter_speech(live: &TcpListener) -> BroadcastController {
    let address = live.local_addr().expect("adres");
    let controller = controller_with(Backends {
        engines: None,
        endpoints: Endpoints {
            gemini: Some(format!("http://{address}/rest")),
            gemini_live: Some(format!("ws://{address}/live")),
            openrouter_speech: Some(format!("ws://{address}/api/alpha/realtime")),
            ..Endpoints::default()
        },
        ..Fixture::default().backends()
    });
    controller
        .set_secret("openrouter_api_key", OPENROUTER_TEST_KEY)
        .expect("klucz");
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::OpenRouterSpeech,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    controller
}

/// Pierwsze żądanie do serwera lokalnego; odpowiedź 403 jak przy odrzuconym kluczu.
fn first_request(listener: &TcpListener) -> String {
    // Bez połączenia test ma paść, a nie czekać bez końca. Zapas ponad 5 s najdłuższej wypowiedzi.
    listener.set_nonblocking(true).expect("nasłuch");
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut stream = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(error) => assert!(Instant::now() < deadline, "brak połączenia: {error}"),
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    stream.set_nonblocking(false).expect("połączenie");
    let mut request = Vec::new();
    let mut byte = [0u8; 1];
    while !request.ends_with(b"\r\n\r\n") {
        assert_eq!(stream.read(&mut byte).expect("nagłówki"), 1);
        request.push(byte[0]);
    }
    let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    String::from_utf8_lossy(&request).into_owned()
}

#[test]
fn the_gemini_preset_recognizes_speech_live_and_reports_a_rejected_key() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let controller = start_online(OnlinePreset::Gemini, &listener);

    let request = first_request(&listener);
    let path = request.lines().next().unwrap_or_default();
    assert!(path.starts_with("GET /live"), "{path}");
    assert!(!path.contains(GEMINI_TEST_KEY), "klucz w adresie");
    assert!(
        request
            .to_lowercase()
            .contains(&format!("x-goog-api-key: {GEMINI_TEST_KEY}")),
        "brak klucza w nagłówku"
    );

    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        let status = controller.status();
        if status.warning.is_some() || Instant::now() > deadline {
            break status;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(
        status.state, "live",
        "transmisja trwa mimo braku strumienia"
    );
    let warning = status.warning.clone().expect("ostrzeżenie");
    assert!(warning.contains("Gemini"), "{warning}");
    assert!(!format!("{status:?}").contains(GEMINI_TEST_KEY));
}

#[test]
fn a_custom_choice_of_services_keeps_the_recognition_of_whole_utterances() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let _controller = start_online(OnlinePreset::Custom, &listener);
    // Ton trwa bez przerwy, więc pierwszy segment kończy limit długości wypowiedzi.
    let request = first_request(&listener);
    assert!(
        request.starts_with("POST /rest"),
        "{}",
        request.lines().next().unwrap_or_default()
    );
}

#[test]
fn speech_to_speech_opens_one_live_session_and_a_refused_key_ends_in_a_warning_not_another_mode() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let controller = start_online(OnlinePreset::SpeechToSpeech, &listener);

    let request = first_request(&listener);
    let path = request.lines().next().unwrap_or_default();
    assert!(path.starts_with("GET /live"), "{path}");
    assert!(!path.contains(GEMINI_TEST_KEY), "klucz w adresie");

    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        let status = controller.status();
        if status.warning.is_some() || Instant::now() > deadline {
            break status;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let warning = status.warning.clone().expect("ostrzeżenie o kluczu");
    assert!(warning.contains("Gemini"), "{warning}");
    assert_eq!(status.state, "live", "słuchacze słyszą ciszę, a nie koniec");
    assert!(!format!("{status:?}").contains(GEMINI_TEST_KEY));
    // Dłużej niż pierwsze ponowienie i niż limit wypowiedzi (5 s), który przy ciągłym
    // tonie kończy pierwszy segment zwykłego rozpoznawania.
    std::thread::sleep(Duration::from_secs(7));
    listener.set_nonblocking(true).expect("nasłuch");
    assert!(
        listener.accept().is_err(),
        "ponowienie z odrzuconym kluczem albo przejście na inny tryb"
    );
}

#[test]
fn openrouter_speech_sends_key_only_in_authorization_header_and_a_refused_key_ends_in_a_warning_not_another_mode()
 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let controller = start_openrouter_speech(&listener);

    let request = first_request(&listener);
    let path = request.lines().next().unwrap_or_default();
    assert!(path.starts_with("GET /api/alpha/realtime"), "{path}");
    assert!(!path.contains(OPENROUTER_TEST_KEY), "klucz w adresie");
    let lower = request.to_lowercase();
    assert!(
        lower.contains(&format!(
            "authorization: bearer {}",
            OPENROUTER_TEST_KEY.to_lowercase()
        )),
        "brak klucza w nagłówku Authorization: {request}"
    );
    assert!(
        !lower.contains("x-goog-api-key"),
        "klucz Gemini w nagłówku: {request}"
    );

    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        let status = controller.status();
        if status.warning.is_some() || Instant::now() > deadline {
            break status;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let warning = status.warning.clone().expect("ostrzeżenie o kluczu");
    assert!(warning.contains("OpenRouter"), "{warning}");
    assert_eq!(status.state, "live", "słuchacze słyszą ciszę, a nie koniec");
    assert!(!format!("{status:?}").contains(OPENROUTER_TEST_KEY));
    // Dłużej niż pierwsze ponowienie i niż limit wypowiedzi (5 s), który przy ciągłym
    // tonie kończy pierwszy segment zwykłego rozpoznawania.
    std::thread::sleep(Duration::from_secs(7));
    listener.set_nonblocking(true).expect("nasłuch");
    assert!(
        listener.accept().is_err(),
        "ponowienie z odrzuconym kluczem albo przejście na inny tryb"
    );
}

#[test]
fn a_file_is_broadcast_without_any_microphone_and_leaves_a_log() {
    let fixture = Fixture::default();
    // Wejście z urządzenia nie działa: dźwięk może dać tylko odtwarzacz.
    fixture.fail_source.store(true, Ordering::SeqCst);
    let controller = controller_with(fixture.backends());
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    // Silniki startują przed dziennikiem, więc przyczyna musi na niego poczekać.
    let failed = Some("sterownik grafiki nie działa".to_string());
    install_engine(
        &controller,
        test_engine(18_972, 30).with_integrated_error(failed),
    );
    let folder = std::env::temp_dir().join(format!("nadawca-sesje-{}", std::process::id()));
    controller.plan_session_log(folder.clone(), "2026-01-02_03-04-05".into(), "9.9.9".into());
    let settings = Settings {
        audio_source: AudioSource::File,
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            workers_ai_account_id: "tajny-numer-konta".into(),
            ..OnlineStages::default()
        },
        app_url: Some("https://tajny.example.com".into()),
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");
    let samples: Vec<u8> = [0.5f32; 1600]
        .iter()
        .flat_map(|sample| sample.to_le_bytes())
        .collect();
    wait_until("dźwięk z odtwarzacza", || {
        controller.player().push(&samples);
        controller.preview().level_ratio > 0.0
    });
    let log = std::fs::read_dir(&folder)
        .unwrap()
        .map(|file| file.unwrap().path())
        .find(|path| path.to_string_lossy().contains("2026-01-02_03-04-05"))
        .expect("plik dziennika");
    // Dziennik zapisuje osobny wątek, więc plik bywa przez chwilę pusty.
    let read = || std::fs::read_to_string(&log).unwrap();
    wait_until("pierwszy wiersz dziennika", || read().contains('\n'));
    let log = read();
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    let _ = std::fs::remove_dir_all(&folder);
    assert!(
        log.contains("9.9.9") && log.contains("\"audio_source\":\"file\""),
        "{log}"
    );
    assert!(!log.contains("tajny"), "adres w dzienniku: {log}");
    assert!(log.contains("sterownik grafiki nie działa"), "{log}");
    assert_eq!(controller.log_error(), None);
}

#[test]
fn an_interpreter_cannot_speak_from_a_file() {
    let settings = Settings {
        audio_source: AudioSource::File,
        ..tunnel_voice_settings()
    };
    let error = controller()
        .start(Distribution::Tunnel, None, &settings)
        .unwrap_err();
    assert!(error.contains("Plik lub link"), "{error}");
}

#[test]
fn a_log_name_cannot_leave_its_folder() {
    let name = crate::session_name;
    assert_eq!(
        name("2026-12-26_19-05-00").as_deref(),
        Some("2026-12-26_19-05-00")
    );
    for bad in [
        "",
        "../../../../plik.txt",
        "2026-12-26 19:05:00",
        "2026-12-26_19-05-000",
    ] {
        assert_eq!(name(bad), None, "{bad}");
    }
}

#[test]
fn local_engine_start_waits_for_slow_teardown() {
    let controller = controller();
    let cancel = controller.engine_start_cancel();
    let released = Arc::new(AtomicBool::new(false));
    let token = TeardownToken::new(Arc::clone(&controller.teardowns));
    let worker = {
        let released = Arc::clone(&released);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            released.store(true, Ordering::SeqCst);
            drop(token);
        })
    };

    controller
        .wait_for_teardowns(&cancel)
        .expect("powinien poczekać na zamknięcie poprzedniej transmisji");
    assert!(
        released.load(Ordering::SeqCst),
        "start silników nie poczekał na koniec zamykania"
    );
    worker.join().expect("wątek zamykania");
}

#[test]
fn stop_interrupts_waiting_for_teardown_before_engine_start() {
    let controller = controller();
    let cancel = controller.engine_start_cancel();
    let token = TeardownToken::new(Arc::clone(&controller.teardowns));
    let stopper = {
        let controller = Arc::new(controller);
        let cancel_clone = Arc::clone(&cancel);
        let controller_ref = Arc::clone(&controller);
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            let _ = controller_ref.stop();
        });
        let started = Instant::now();
        let error = controller
            .wait_for_teardowns(&cancel_clone)
            .expect_err("Stop powinien przerwać czekanie");
        assert_eq!(error, ENGINE_START_CANCELLED);
        assert!(started.elapsed() < Duration::from_secs(1));
        (stopper, token)
    };
    drop(stopper.1);
    stopper.0.join().expect("wątek stop");
}

#[test]
fn wait_for_teardowns_times_out_when_teardown_hangs() {
    let controller = controller();
    let cancel = controller.engine_start_cancel();
    let _token = TeardownToken::new(Arc::clone(&controller.teardowns));
    let error = controller
        .wait_for_teardowns_within(&cancel, Duration::from_millis(80))
        .expect_err("powinien zwrócić błąd po upływie limitu");
    assert_eq!(error, TEARDOWN_TIMEOUT);
}

/// Brama z `Condvar` bez `sleep`: budzi zablokowane `SlowStt` natychmiast i zwalnia je przy panice.
struct SlowGate {
    open: Mutex<bool>,
    changed: std::sync::Condvar,
}

impl SlowGate {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            open: Mutex::new(false),
            changed: std::sync::Condvar::new(),
        })
    }

    fn wait(&self) {
        let guard = lock(&self.open);
        let _ = self
            .changed
            .wait_timeout_while(guard, Duration::from_secs(10), |open| !*open);
    }

    fn release(&self) {
        *lock(&self.open) = true;
        self.changed.notify_all();
    }
}

struct GateGuard(Arc<SlowGate>);

impl Drop for GateGuard {
    fn drop(&mut self) {
        self.0.release();
    }
}

/// Źródło podaje skrypt, a potem cichy ton, żeby `InputWatch` nie wywołał ostrzeżenia o ciszy.
struct KeepAliveScriptedSource {
    data: Vec<f32>,
    position: usize,
}

impl PcmSource for KeepAliveScriptedSource {
    fn read(&mut self, max: usize) -> Vec<f32> {
        if self.position >= self.data.len() {
            return tone(0.01, max.min(1600));
        }
        let end = (self.position + max.min(1600)).min(self.data.len());
        let samples = self.data[self.position..end].to_vec();
        self.position = end;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// STT blokujący się na bramce, żeby szybkie wypowiedzi przepełniły kolejkę (`dropped > 0`).
struct SlowStt {
    gate: Arc<SlowGate>,
}

impl Stt for SlowStt {
    fn transcribe(&mut self, _pcm: &[f32], _lang: &str) -> Result<String, EngineError> {
        self.gate.wait();
        Ok("Ave Maria".into())
    }
}

fn lagging_backends(fixture: &Fixture, gate: Arc<SlowGate>) -> Backends {
    let mut data = Vec::new();
    for _ in 0..12 {
        data.extend(utterance());
    }
    Backends {
        source: Arc::new(move |_device, _rate| {
            Ok(Box::new(KeepAliveScriptedSource {
                data: data.clone(),
                position: 0,
            }) as Box<dyn PcmSource>)
        }),
        engines: Some(Arc::new(move || {
            Ok(Engines {
                mode: Mode::Local,
                stt: Box::new(SlowStt {
                    gate: Arc::clone(&gate),
                }),
                translator: Box::new(FakeTranslator),
                tts: Box::new(FakeTts),
            })
        })),
        ..fixture.backends()
    }
}

#[test]
fn a_changed_address_does_not_hide_the_local_lag() {
    let lag = || local_lag_warning(0, true);
    let both = address_or_lag_warning(true, lag()).expect("ostrzeżenie");
    assert!(both.contains(TUNNEL_ADDRESS_CHANGED), "{both}");
    assert!(both.contains(LOCAL_LAG_RECOMMEND_ONLINE), "{both}");
    assert_eq!(address_or_lag_warning(false, lag()), lag());
    assert_eq!(
        address_or_lag_warning(true, None).as_deref(),
        Some(TUNNEL_ADDRESS_CHANGED)
    );
    assert_eq!(address_or_lag_warning(false, None), None);
}

#[test]
fn local_lag_warning_triggers_on_high_latency_or_recent_drops() {
    assert_eq!(local_lag_warning(0, false), None);
    assert_eq!(local_lag_warning(14_999, false), None);
    assert_eq!(
        local_lag_warning(15_000, false).as_deref(),
        Some(LOCAL_LAG_RECOMMEND_ONLINE)
    );
    assert_eq!(
        local_lag_warning(0, true).as_deref(),
        Some(LOCAL_LAG_RECOMMEND_ONLINE)
    );
}

#[test]
fn local_lag_recommends_online_mode_in_status_warning() {
    let fixture = Fixture::default();
    let gate = SlowGate::new();
    let _guard = GateGuard(Arc::clone(&gate));
    let controller = controller_with(lagging_backends(&fixture, Arc::clone(&gate)));
    install_engine(&controller, test_engine(41_090, 60));
    let settings = Settings {
        translation: TranslationMode::MachineLocal,
        distribution: Distribution::Tunnel,
        ..Settings::default()
    };
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");

    wait_until("zalecenie trybu online przy opóźnieniu lokalnym", || {
        controller.status().warning.as_deref() == Some(LOCAL_LAG_RECOMMEND_ONLINE)
    });

    // Martwy silnik lokalny ma wyższy priorytet niż zalecenie trybu online.
    use broadcaster::local_adapters::{EngineCommand, WaitPolicy};
    let (binary, args) = if cfg!(windows) {
        ("cmd", vec!["/C", "exit", "0"])
    } else {
        ("/bin/sh", vec!["-c", "exit 0"])
    };
    let dead = LocalEngines::launch(
        vec![EngineCommand {
            name: "mt",
            binary: binary.into(),
            args: args.into_iter().map(String::from).collect(),
            port: 41_091,
        }],
        WaitPolicy::default(),
        &AtomicBool::new(false),
        &mut |process, _, _| {
            let deadline = Instant::now() + Duration::from_secs(5);
            while process.is_running() && Instant::now() < deadline {
                std::thread::yield_now();
            }
            Ok(())
        },
    )
    .expect("uruchomienie martwego silnika");
    {
        let mut slot = lock(&controller.local_engines);
        let old = slot.replace(dead);
        if let Some(mut engines) = old {
            engines.stop();
        }
    }
    wait_until("martwy silnik zasłania zalecenie online", || {
        controller
            .status()
            .warning
            .as_deref()
            .is_some_and(|w| w.contains("tłumaczenia"))
    });

    // Martwy tunel nadal ma wyższy priorytet niż martwy silnik i zalecenie trybu online.
    lose_tunnel_for_good(&fixture);
    wait_until("ostrzeżenie o martwym tunelu", || {
        controller.status().warning.as_deref() == Some(TUNNEL_DEAD)
    });

    gate.release();
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn online_mode_does_not_show_local_lag_recommendation() {
    let fixture = Fixture::default();
    let gate = SlowGate::new();
    let _guard = GateGuard(Arc::clone(&gate));
    let controller = controller_with(lagging_backends(&fixture, Arc::clone(&gate)));
    let settings = Settings {
        translation: TranslationMode::MachineOnline,
        distribution: Distribution::Tunnel,
        online: OnlineStages {
            preset: OnlinePreset::Gemini,
            ..OnlineStages::default()
        },
        ..Settings::default()
    };
    controller
        .set_secret("gemini_api_key", "klucz-testowy")
        .expect("klucz");
    controller
        .start(Distribution::Tunnel, None, &settings)
        .expect("start");

    wait_until("utrata porcji w trybie online", || {
        let session = lock(&controller.session);
        session
            .live
            .as_ref()
            .is_some_and(|live| live.snapshot().dropped > 0)
    });
    assert_ne!(
        controller.status().warning.as_deref(),
        Some(LOCAL_LAG_RECOMMEND_ONLINE)
    );

    gate.release();
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

/// Tunel zastępczy z własnym przełącznikiem życia i własnym adresem (#960).
struct NumberedTunnel {
    url: String,
    running: Arc<AtomicBool>,
    dropped: Arc<AtomicUsize>,
}

impl TunnelProcess for NumberedTunnel {
    fn public_url(&self) -> &str {
        &self.url
    }

    fn is_running(&mut self) -> bool {
        self.running.load(Ordering::SeqCst)
    }
}

impl Drop for NumberedTunnel {
    fn drop(&mut self) {
        self.dropped.fetch_add(1, Ordering::SeqCst);
    }
}

/// Kolejne starty tunelu: każdy dostaje nowy adres, jak quick tunnel.
#[derive(Default)]
struct Tunnels {
    running: Mutex<Vec<Arc<AtomicBool>>>,
    dropped: Arc<AtomicUsize>,
}

impl Tunnels {
    fn starter(self: &Arc<Self>) -> TunnelStarter {
        let tunnels = Arc::clone(self);
        Arc::new(move |_explicit, _url, _cancel| Ok(tunnels.open()))
    }

    fn open(&self) -> Box<dyn TunnelProcess> {
        let mut all = lock(&self.running);
        let running = Arc::new(AtomicBool::new(true));
        all.push(Arc::clone(&running));
        Box::new(NumberedTunnel {
            url: format!("https://tunel-{}.trycloudflare.com", all.len()),
            running,
            dropped: Arc::clone(&self.dropped),
        })
    }

    fn started(&self) -> usize {
        lock(&self.running).len()
    }

    fn dropped(&self) -> usize {
        self.dropped.load(Ordering::SeqCst)
    }

    /// Kończy proces ostatnio uruchomionego tunelu.
    fn kill_last(&self) {
        lock(&self.running)
            .last()
            .expect("tunel")
            .store(false, Ordering::SeqCst);
    }
}

#[test]
fn a_dead_tunnel_is_restarted_with_a_new_address_and_the_broadcast_keeps_running() {
    let tunnels = Arc::new(Tunnels::default());
    let fixture = Fixture::default();
    let controller = controller_with(Backends {
        tunnel: tunnels.starter(),
        ..fixture.backends()
    });
    let first = controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start")
        .tunnel_url
        .expect("adres");
    assert!(first.starts_with("https://tunel-1."), "{first}");

    tunnels.kill_last();
    wait_until("nowy adres", || {
        controller
            .status()
            .tunnel_url
            .is_some_and(|url| url.starts_with("https://tunel-2."))
    });
    let status = controller.status();
    let url = status.tunnel_url.clone().expect("nowy adres");
    assert_eq!(status.state, "live");
    assert_eq!(status.warning.as_deref(), Some(TUNNEL_ADDRESS_CHANGED));
    // Ta sama ścieżka strumienia: lokalny serwer działa dalej.
    assert_eq!(url, first.replace("tunel-1.", "tunel-2."));
    let pairing = controller.pairing(Distribution::Tunnel, None);
    assert_eq!(pairing.url.as_deref(), Some(url.as_str()));
    assert!(pairing.qr_svg.is_some());
    let sent = controller.preview().sent;
    wait_until("dalsza wysyłka", || controller.preview().sent > sent);
    assert_eq!(fixture.engines_built.load(Ordering::SeqCst), 0);
    assert_eq!(tunnels.dropped(), 1, "stary proces został");

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    assert_eq!(tunnels.dropped(), tunnels.started());
}

/// Kontroler z numerowanymi tunelami i podanymi zasadami ponownego startu; zwraca go
/// po uruchomieniu transmisji.
fn live_with_tunnels(starter: TunnelStarter, retry: TunnelRetry) -> BroadcastController {
    let controller = controller_with(Backends {
        tunnel: starter,
        tunnel_retry: retry,
        ..Fixture::default().backends()
    });
    controller
        .start(Distribution::Tunnel, None, &tunnel_voice_settings())
        .expect("start");
    controller
}

#[test]
fn restarts_stop_after_the_limit_and_leave_no_process() {
    let tunnels = Arc::new(Tunnels::default());
    // Każdy nowy tunel od razu pada: licznik prób nie może się zerować.
    let starter: TunnelStarter = {
        let tunnels = Arc::clone(&tunnels);
        Arc::new(move |_explicit, _url, _cancel| {
            let process = tunnels.open();
            if tunnels.started() > 1 {
                tunnels.kill_last();
            }
            Ok(process)
        })
    };
    let controller = live_with_tunnels(
        starter,
        TunnelRetry {
            delays: vec![Duration::from_millis(10); 3],
            stable_after: Duration::from_secs(60),
        },
    );

    tunnels.kill_last();
    wait_until("koniec prób", || {
        controller.status().warning.as_deref() == Some(TUNNEL_DEAD)
    });
    assert_eq!(tunnels.started(), 4, "start i trzy ponowienia");
    assert_eq!(tunnels.dropped(), 4);
    let status = controller.status();
    assert_eq!(status.state, "live");
    assert_eq!(status.tunnel_url, None);
    assert_eq!(controller.pairing(Distribution::Tunnel, None).url, None);

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
}

#[test]
fn a_tunnel_that_ran_long_enough_gets_the_full_number_of_attempts_again() {
    let tunnels = Arc::new(Tunnels::default());
    let controller = live_with_tunnels(
        tunnels.starter(),
        TunnelRetry {
            delays: vec![Duration::from_millis(10)],
            stable_after: Duration::ZERO,
        },
    );
    for next in 2..=4 {
        tunnels.kill_last();
        wait_until("kolejny tunel", || {
            controller
                .status()
                .tunnel_url
                .is_some_and(|url| url.starts_with(&format!("https://tunel-{next}.")))
        });
    }
    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    assert_eq!(tunnels.dropped(), tunnels.started());
}

#[test]
fn stop_during_the_wait_before_a_restart_starts_nothing() {
    let tunnels = Arc::new(Tunnels::default());
    let controller = live_with_tunnels(
        tunnels.starter(),
        TunnelRetry {
            delays: vec![Duration::from_secs(600)],
            stable_after: Duration::from_secs(60),
        },
    );
    tunnels.kill_last();
    wait_until("ostrzeżenie o wznawianiu", || {
        controller.status().warning.as_deref() == Some(TUNNEL_RESTARTING)
    });
    assert_eq!(controller.status().tunnel_url, None);

    controller.stop();
    wait_until("zamknięcie transmisji", || !controller.is_live());
    assert_eq!(tunnels.started(), 1);
    assert_eq!(tunnels.dropped(), 1);
}

#[test]
fn stop_during_a_restart_leaves_no_process() {
    let tunnels = Arc::new(Tunnels::default());
    let (entered_tx, entered_rx) = channel::<()>();
    let entered = Mutex::new(entered_tx);
    // Drugi start czeka jak cloudflared na adres i oddaje proces mimo anulowania.
    let starter: TunnelStarter = {
        let tunnels = Arc::clone(&tunnels);
        Arc::new(move |_explicit, _url, cancel| {
            if tunnels.started() > 0 {
                let _ = lock(&entered).send(());
                wait_until("anulowanie startu tunelu", || cancel.load(Ordering::SeqCst));
            }
            Ok(tunnels.open())
        })
    };
    let controller = live_with_tunnels(
        starter,
        TunnelRetry {
            delays: vec![Duration::from_millis(10)],
            stable_after: Duration::from_secs(60),
        },
    );
    tunnels.kill_last();
    entered_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("ponowny start doszedł do tunelu");

    let stopped = controller.stop();
    assert_eq!(stopped.state, "stopped");
    wait_until("zamknięcie transmisji", || !controller.is_live());
    assert_eq!(tunnels.started(), 2);
    assert_eq!(tunnels.dropped(), 2, "proces z przerwanego startu został");
}
