//! Cały tor lokalny na prawdziwych modelach (ADR-0140): dźwięk, filtr, rozpoznanie,
//! tłumaczenie, głos.
//!
//! Pomijany w zwykłych testach, bo pobiera ok. 5 GB. Uruchomienie:
//!
//! ```text
//! REAL_ENGINES_DIR=<katalog na modele> REAL_ENGINES_SPEECH=<mowa.pcm> \
//!   cargo test --release --test real_engines -- --ignored --nocapture
//! ```
//!
//! `mowa.pcm` to francuskie zdanie o modlitwie o pokój: 16 kHz, mono, `s16le`.
//! `REAL_ENGINES_CPU=1` liczy wszystko na procesorze. `REAL_ENGINES_ANSWERS_ONLY=1` sprawdza
//! tylko, czy rozpoznanie i tłumaczenie odpowiadają poprawnie (bez transmisji i głosu). Na macOS `WHISPER_SERVER` wskazuje
//! program zbudowany przez `scripts/ci/build-whisper-server-macos.sh`.

use broadcaster::chunking::{FRAME_SAMPLES, SAMPLE_RATE, Vad, VadOptions};
use broadcaster::clock::ManualClock;
use broadcaster::denoise::{DenoisedSource, Denoiser};
use broadcaster::live::PcmSource;
use broadcaster::local_adapters::{
    BackupVoice, CodecTtsServer, EngineModels, EnginePaths, GpuStatus, LlamaServerTranslator,
    LocalEngines, Placement, WhisperServerStt,
};
use broadcaster::models::{MODELS, Sources, download_model, engine_spec, ensure_engine};
use broadcaster::parallel::ParallelPipeline;
use broadcaster::pipeline::{Engines, Languages, Mode, Step, Tts};
use broadcaster::sink::{Sink, SinkError};
use broadcaster::supertonic::Supertonic;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

static NEVER: AtomicBool = AtomicBool::new(false);

/// Źródło tylko dla filtra: dźwięk podajemy wprost do `clean`.
struct Silent;

impl PcmSource for Silent {
    fn read(&mut self, _max: usize) -> Vec<f32> {
        Vec::new()
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Zapamiętuje najgłośniejszą próbkę wysłaną do słuchacza.
struct Loudest(Arc<Mutex<f32>>);

impl Sink for Loudest {
    fn send(&mut self, pcm: &[f32]) -> Result<(), SinkError> {
        let mut loudest = self.0.lock().unwrap();
        *loudest = pcm
            .iter()
            .fold(*loudest, |max, sample| max.max(sample.abs()));
        Ok(())
    }
}

fn gpu() -> GpuStatus {
    GpuStatus {
        available: std::env::var_os("REAL_ENGINES_CPU").is_none(),
        name: None,
        reason: String::new(),
        // Podana wolna pamięć pozwala sprawdzić także większy tłumacz (ADR-0142).
        free_mib: std::env::var("REAL_ENGINES_FREE_MIB")
            .ok()
            .map(|free| free.parse().unwrap()),
        shared_memory: false,
        integrated: None,
    }
}

fn model(dir: &Path, key: &str) -> PathBuf {
    let spec = MODELS.iter().find(|model| model.key == key).unwrap();
    download_model(spec, dir, &Sources::from_env(), &NEVER, &mut |_| {}).unwrap()
}

/// Silnik z oficjalnego wydania albo, na macOS, zbudowany ze źródeł.
fn engine(dir: &Path, key: &str) -> PathBuf {
    match engine_spec(key) {
        Some(spec) => ensure_engine(spec, dir, &NEVER, &mut |_| {}).unwrap(),
        None => std::env::var_os("WHISPER_SERVER")
            .expect("na tej platformie podaj WHISPER_SERVER")
            .into(),
    }
}

#[test]
#[ignore = "pobiera ok. 5 GB modeli; wymaga REAL_ENGINES_DIR i REAL_ENGINES_SPEECH"]
fn french_speech_becomes_polish_speech() {
    let dir = PathBuf::from(std::env::var_os("REAL_ENGINES_DIR").expect("REAL_ENGINES_DIR"));
    let speech = std::fs::read(std::env::var_os("REAL_ENGINES_SPEECH").expect("mowa")).unwrap();
    let (model_dir, engine_dir) = (dir.join("models"), dir.join("engines"));

    let placement = Placement::for_gpu(&gpu());
    let paths = EnginePaths {
        stt: engine(
            &engine_dir,
            if placement.stt_on_gpu {
                "stt"
            } else {
                "stt-cpu"
            },
        ),
        stt_cpu: engine(&engine_dir, "stt-cpu"),
        mt: engine(&engine_dir, "mt"),
        tts: placement.tts_on_gpu.then(|| engine(&engine_dir, "tts")),
    };
    for spec in MODELS
        .iter()
        .filter(|spec| spec.key.starts_with("cpu-voice"))
    {
        model(&model_dir, spec.key);
    }
    let gpu_voice = |key: &str| {
        if placement.tts_on_gpu {
            model(&model_dir, key)
        } else {
            PathBuf::new()
        }
    };
    let models = EngineModels {
        denoiser: model(&model_dir, "denoiser"),
        stt: model(
            &model_dir,
            if placement.stt_on_gpu {
                "asr"
            } else {
                "asr-cpu"
            },
        ),
        stt_cpu: model(&model_dir, "asr-cpu"),
        mt: model(&model_dir, "mt"),
        mt_large: if placement.large_mt {
            model(&model_dir, "mt-large")
        } else {
            PathBuf::new()
        },
        tts: gpu_voice("tts"),
        tts_codec: gpu_voice("tts-codec"),
        cpu_voice: model_dir.clone(),
    };

    let started = Instant::now();
    // Mac w CI ma 7 GB, więc zwykły start by odmówił (sprawdzają to testy jednostkowe).
    let free_mib = Some(4_600);
    let local =
        LocalEngines::start_with_free_ram(&paths, &models, placement, gpu, free_mib, &NEVER)
            .unwrap();
    println!("{placement:?}, silniki gotowe po {:?}", started.elapsed());
    let load_cpu_voice = move || -> Result<Box<dyn Tts + Send>, String> {
        Ok(Box::new(Supertonic::load(&model_dir)?))
    };
    let tts: Box<dyn Tts + Send> = match local.endpoint("tts") {
        Some(endpoint) => Box::new(BackupVoice::new(
            Box::new(CodecTtsServer::new(endpoint.clone())),
            Box::new(load_cpu_voice),
            local.voice_moved(),
        )),
        None => load_cpu_voice().unwrap(),
    };
    let mut engines = Engines {
        mode: Mode::Local,
        stt: Box::new(WhisperServerStt::reviving(
            local.engine("stt").unwrap().clone(),
        )),
        translator: Box::new(LlamaServerTranslator::reviving(
            local.engine("mt").unwrap().clone(),
            "mt",
        )),
        tts,
    };

    let samples: Vec<f32> = speech
        .as_chunks::<2>()
        .0
        .iter()
        .map(|bytes| f32::from(i16::from_le_bytes(*bytes)) / 32768.0)
        .collect();

    // Wirtualna karta w CI liczy zbyt wolno na transmisję, więc pytamy silniki wprost.
    if std::env::var_os("REAL_ENGINES_ANSWERS_ONLY").is_some() {
        let text = engines.stt.transcribe(&samples, "fr").unwrap();
        println!("{text}");
        assert!(text.contains("paix"));
        let sentence = "Nous prions pour la paix.";
        let translation = engines.translator.translate(sentence, "fr", "pl").unwrap();
        println!("{translation}");
        assert!(translation.contains("pok"));
        assert_eq!(local.moved_stages(), Vec::<&str>::new());
        return;
    }

    let filter = Denoiser::load(&models.denoiser).unwrap();
    let loudest = Arc::new(Mutex::new(0.0));
    // Maszyna CI potrzebuje ponad 20 s na zdanie, a transmisja takie zdania pomija (ADR-0155).
    // Tu liczy się poprawny wynik, więc zegar potoku stoi.
    let mut pipeline = ParallelPipeline::new(
        engines,
        Loudest(Arc::clone(&loudest)),
        Languages {
            source: "fr".into(),
            target: "pl".into(),
        },
        8,
    )
    .with_clock(Box::new(ManualClock::new()));
    pipeline.begin();

    let started = Instant::now();
    let mut source = DenoisedSource::new(Box::new(Silent), filter);
    let mut vad = Vad::new(VadOptions::local());
    let mut sentences = 0;
    // Dwie sekundy ciszy na końcu zamykają ostatnie zdanie.
    let mut samples = samples;
    samples.resize(samples.len() + 2 * SAMPLE_RATE as usize, 0.0);
    for frame in samples.as_chunks_mut::<FRAME_SAMPLES>().0 {
        let voice = source.clean(frame).unwrap();
        for segment in vad.push_frame_with_voice(frame, &voice) {
            pipeline.push_segment(&segment);
            sentences += 1;
        }
    }
    assert!(sentences > 0, "filtr albo podział nie znalazł mowy");
    pipeline.finish_input();

    let (mut text, mut translation) = (String::new(), String::new());
    for _ in 0..sentences {
        match pipeline.steps().recv_timeout(Duration::from_secs(180)) {
            Ok(Step::Sent(sentence)) => {
                text.push_str(&sentence.source_text.to_lowercase());
                translation.push_str(&sentence.translated_text.to_lowercase());
            }
            other => panic!("zdanie nie przeszło toru: {other:?}"),
        }
    }
    println!(
        "{text}\n{translation}\n{sentences} zdań w {:?}",
        started.elapsed()
    );
    assert!(text.contains("paix"), "rozpoznano „{text}”");
    assert!(
        translation.contains("pok"),
        "przetłumaczono „{translation}”"
    );
    assert!(*loudest.lock().unwrap() > 0.05, "głos jest niesłyszalny");
    assert_eq!(pipeline.stop().dropped, 0);
    assert_eq!(local.moved_stages(), Vec::<&str>::new());
}
