//! Testy cyklu życia lokalnych silników (ADR-0116): bez sieci, z wstrzykiwanym zegarem.

use broadcaster::local_adapters::{
    BackupVoice, EngineCommand, GpuRestart, GpuStatus, LlamaServerTranslator, LocalEngines,
    RestartPlan, SidecarProcess, WaitPolicy, WhisperServerStt, free_local_port,
};
use broadcaster::pipeline::{EngineError, Stt, Translator, Tts};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Portu 1 system nie przydziela testom, więc nikt na nim nie odpowie.
const DEAD_ADDRESS: &str = "127.0.0.1:1";

/// Start bez anulowania.
static NEVER: AtomicBool = AtomicBool::new(false);

/// Atrapa `/health`: odpowiedzi po kolei, potem zamknięcie serwera.
fn serve_health(statuses: Vec<u16>) -> (String, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        for status in statuses {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let mut buffer = [0u8; 1024];
            let _ = stream.read(&mut buffer);
            let (reason, body) = if status == 200 {
                ("OK", "{\"status\":\"ok\"}")
            } else {
                ("Service Unavailable", "{\"status\":\"loading model\"}")
            };
            let response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
        }
    });
    (format!("http://{address}"), handle)
}

#[test]
fn wait_ready_polls_health_with_injected_clock() {
    let (url, server) = serve_health(vec![503, 200]);
    let dir = temp_dir("health-ok");
    let pid_file = dir.join("pid");
    let (binary, args) = fake_sidecar(&dir, &pid_file);
    let mut process = SidecarProcess::spawn(&binary, &args).unwrap();

    let epoch = Instant::now();
    let mut ticks = 0u32;
    let mut now = move || {
        ticks += 1;
        epoch + Duration::from_millis(10) * ticks
    };
    let mut sleeps = 0u32;
    let mut sleep = |_: Duration| sleeps += 1;
    let policy = WaitPolicy {
        timeout: Duration::from_millis(100),
        poll_interval: Duration::from_millis(10),
    };

    process
        .wait_ready_with(&url, policy, &NEVER, &mut sleep, &mut now)
        .unwrap();
    assert_eq!(sleeps, 1, "jedna odpowiedź 503, potem gotowość");

    server.join().unwrap();
    process.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn wait_ready_times_out_when_health_never_ok() {
    let dir = temp_dir("health-timeout");
    let pid_file = dir.join("pid");
    let (binary, args) = fake_sidecar(&dir, &pid_file);
    let mut process = SidecarProcess::spawn(&binary, &args).unwrap();

    let epoch = Instant::now();
    let mut ticks = 0u32;
    let mut now = move || {
        ticks += 1;
        epoch + Duration::from_millis(10) * ticks
    };
    let mut sleep = |_: Duration| {};
    let policy = WaitPolicy {
        timeout: Duration::from_millis(50),
        poll_interval: Duration::from_millis(10),
    };

    let error = process
        .wait_ready_with(
            &format!("http://{DEAD_ADDRESS}"),
            policy,
            &NEVER,
            &mut sleep,
            &mut now,
        )
        .unwrap_err();
    assert_eq!(error, EngineError::Timeout);

    process.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn wait_ready_reports_process_that_exited() {
    let dir = temp_dir("health-exit");
    let (binary, args) = exiting_process();
    let mut process = SidecarProcess::spawn(&binary, &args).unwrap();
    for _ in 0..500 {
        if !process.is_running() {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
    let policy = WaitPolicy {
        timeout: Duration::from_secs(1),
        poll_interval: Duration::from_millis(10),
    };
    let error = process
        .wait_ready("http://127.0.0.1:9", policy, &NEVER)
        .unwrap_err();
    assert!(
        matches!(error, EngineError::Unavailable(ref why) if why.contains("zakończył")),
        "{error:?}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn launch_failure_stops_already_started_engines() {
    let dir = temp_dir("launch-fail");
    let (binary_a, args_a) = fake_sidecar(&dir, &dir.join("a.pid"));
    let (binary_b, args_b) = fake_sidecar(&dir, &dir.join("b.pid"));
    let commands = vec![
        EngineCommand {
            name: "stt",
            binary: binary_a,
            args: args_a,
            port: 41001,
        },
        EngineCommand {
            name: "mt",
            binary: binary_b,
            args: args_b,
            port: 41002,
        },
    ];
    let mut calls = 0u32;
    let mut pids = Vec::new();

    let error = LocalEngines::launch(
        commands,
        WaitPolicy::default(),
        &NEVER,
        &mut |process, _, _| {
            calls += 1;
            pids.push(process.id().expect("pid"));
            if calls == 2 {
                Err(EngineError::Unavailable("test".to_string()))
            } else {
                Ok(())
            }
        },
    )
    .unwrap_err();

    assert!(
        matches!(error, EngineError::Unavailable(ref why) if why.contains("silnik mt")),
        "{error:?}"
    );
    assert_eq!(pids.len(), 2);
    for pid in pids {
        assert!(
            !process_exists(pid),
            "proces {pid} nie może zostać osierocony"
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn launch_exposes_distinct_endpoints_and_stop_or_drop_kills_processes() {
    let dir = temp_dir("launch-ok");
    let (binary_a, args_a) = fake_sidecar(&dir, &dir.join("a.pid"));
    let (binary_b, args_b) = fake_sidecar(&dir, &dir.join("b.pid"));
    let commands = vec![
        EngineCommand {
            name: "stt",
            binary: binary_a.clone(),
            args: args_a.clone(),
            port: 41003,
        },
        EngineCommand {
            name: "mt",
            binary: binary_b.clone(),
            args: args_b.clone(),
            port: 41004,
        },
    ];
    let mut pids = Vec::new();
    let mut engines = LocalEngines::launch(
        commands,
        WaitPolicy::default(),
        &NEVER,
        &mut |process, _, _| {
            pids.push(process.id().expect("pid"));
            Ok(())
        },
    )
    .unwrap();

    let stt = engines.endpoint("stt").expect("stt").base_url.clone();
    let mt = engines.endpoint("mt").expect("mt").base_url.clone();
    assert_eq!(
        (stt.as_str(), mt.as_str()),
        ("http://127.0.0.1:41003", "http://127.0.0.1:41004"),
        "adres adaptera to port podany serwerowi"
    );
    assert!(engines.endpoint("tts").is_none());

    engines.stop();
    assert!(engines.endpoint("stt").is_none());
    for pid in &pids {
        assert!(!process_exists(*pid));
    }

    // Drop także zatrzymuje procesy.
    let commands = vec![EngineCommand {
        name: "tts",
        binary: binary_a,
        args: args_a,
        port: 41005,
    }];
    let mut second_pid = None;
    let engines = LocalEngines::launch(
        commands,
        WaitPolicy::default(),
        &NEVER,
        &mut |process, _, _| {
            second_pid = process.id();
            Ok(())
        },
    )
    .unwrap();
    drop(engines);
    assert!(!process_exists(second_pid.expect("pid")));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cancel_during_wait_kills_the_starting_engine_and_skips_the_rest() {
    let dir = temp_dir("launch-cancel");
    let (binary, args) = fake_sidecar(&dir, &dir.join("a.pid"));
    let command = |name, port| EngineCommand {
        name,
        binary: binary.clone(),
        args: args.clone(),
        port,
    };
    let cancel = AtomicBool::new(false);
    let mut pids = Vec::new();
    let started = Instant::now();
    // Nikt nie odpowiada na /health: bez anulowania czekanie trwałoby 60 s.
    let port = free_local_port().unwrap();
    let error = LocalEngines::launch(
        vec![command("stt", port), command("mt", port)],
        WaitPolicy::default(),
        &cancel,
        &mut |process, config, policy| {
            pids.push(process.id().expect("pid"));
            cancel.store(true, Ordering::SeqCst);
            process.wait_ready(&config.base_url, policy, &cancel)
        },
    )
    .unwrap_err();
    assert!(error.to_string().contains("anulowany"), "{error}");
    assert!(started.elapsed() < Duration::from_secs(20));
    assert_eq!(pids.len(), 1, "drugi silnik nie może wystartować");
    assert!(!process_exists(pids[0]));

    // Anulowanie po gotowości pierwszego silnika też zatrzymuje zestaw.
    cancel.store(false, Ordering::SeqCst);
    let mut pids = Vec::new();
    LocalEngines::launch(
        vec![command("stt", port), command("mt", port)],
        WaitPolicy::default(),
        &cancel,
        &mut |process, _, _| {
            pids.push(process.id().expect("pid"));
            cancel.store(true, Ordering::SeqCst);
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(pids.len(), 1);
    assert!(!process_exists(pids[0]));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn all_running_notices_an_engine_that_died() {
    let dir = temp_dir("dead-engine");
    let (alive, alive_args) = fake_sidecar(&dir, &dir.join("a.pid"));
    let (dead, dead_args) = exiting_process();
    let mut engines = LocalEngines::launch(
        vec![
            EngineCommand {
                name: "stt",
                binary: alive,
                args: alive_args,
                port: 41006,
            },
            EngineCommand {
                name: "mt",
                binary: dead,
                args: dead_args,
                port: 41007,
            },
        ],
        WaitPolicy::default(),
        &NEVER,
        &mut |_, _, _| Ok(()),
    )
    .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while engines.all_running() {
        assert!(
            Instant::now() < deadline,
            "martwy silnik uznany za działający"
        );
        thread::sleep(Duration::from_millis(10));
    }
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Jak zawodzi serwer rozpoznawania z testu.
#[derive(Clone, Copy)]
enum Fault {
    /// Połączenie zerwane bez odpowiedzi.
    Crash,
    /// HTTP 500 z działającego procesu.
    BadAnswer,
    /// Połączenie zerwane, a potem pod tym adresem słucha `llama-server`, który nie zna `/inference`.
    Replaced,
    /// Poprawna odpowiedź po czasie: karta zajęta przez inny program.
    Slow,
}

/// Serwer rozpoznawania: `faults` żądań zawodzi, potem odpowiada tekstem.
fn serve_stt_after(mut faults: u32, fault: Fault) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            let mut data = Vec::new();
            let mut buffer = [0u8; 4096];
            let is_health = loop {
                let read = stream.read(&mut buffer).unwrap_or(0);
                data.extend_from_slice(&buffer[..read]);
                let text = String::from_utf8_lossy(&data);
                if text.starts_with("GET ") {
                    break true;
                }
                // Koniec formularza: nazwa ostatniego pola i zamykająca granica.
                if read == 0 || text.trim_end().ends_with(['-', '}']) {
                    break false;
                }
            };
            let mut status = "200 OK";
            if !is_health && faults > 0 {
                faults -= 1;
                match fault {
                    Fault::Crash | Fault::Replaced => continue,
                    Fault::BadAnswer => status = "500 Internal Server Error",
                    Fault::Slow => thread::sleep(Duration::from_millis(2_600)),
                }
            }
            if matches!(fault, Fault::Replaced) && data.starts_with(b"POST /inference") {
                status = "404 Not Found";
            }
            // Pierwsze pole czyta adapter karty, drugie adapter procesora.
            let body =
                r#"{"text":"Le Seigneur","choices":[{"message":{"content":"Le Seigneur"}}]}"#;
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    port
}

fn free_card() -> GpuStatus {
    GpuStatus {
        available: true,
        name: None,
        reason: String::new(),
        free_mib: Some(8_000),
        shared_memory: false,
        integrated: None,
    }
}

/// Mac, na którym nie udało się odczytać pamięci.
fn unread_mac() -> GpuStatus {
    GpuStatus {
        free_mib: None,
        shared_memory: true,
        ..free_card()
    }
}

fn full_card() -> GpuStatus {
    GpuStatus {
        free_mib: Some(1_200),
        ..free_card()
    }
}

/// Silnik, który padł, i zestaw z planem wznowienia; drugi element to pliki PID wersji
/// na kartę i na procesor.
fn crashed_stt(
    dir: &Path,
    (faults, fault): (u32, Fault),
    gpu: fn() -> GpuStatus,
) -> (LocalEngines, PathBuf, PathBuf) {
    let port = serve_stt_after(faults, fault);
    let (binary, args) = exiting_process();
    let mut engines = LocalEngines::launch(
        vec![EngineCommand {
            name: "stt",
            binary,
            args,
            port,
        }],
        WaitPolicy::default(),
        &NEVER,
        &mut |_, _, _| Ok(()),
    )
    .unwrap();
    while engines.all_running() {
        thread::yield_now();
    }
    let command = |name: &str| {
        let folder = dir.join(name);
        std::fs::create_dir_all(&folder).unwrap();
        let pid = folder.join("pid");
        let (binary, args) = fake_sidecar(&folder, &pid);
        let command = EngineCommand {
            name: "stt",
            binary,
            args,
            port,
        };
        (command, pid)
    };
    let ((on_gpu, gpu_pid), (on_cpu, cpu_pid)) = (command("gpu"), command("cpu"));
    engines.set_restart(
        "stt",
        RestartPlan {
            on_gpu: Some(GpuRestart {
                command: on_gpu,
                needed_mib: 2_000,
                gpu,
            }),
            on_cpu,
            moved_to_cpu: false,
        },
    );
    (engines, gpu_pid, cpu_pid)
}

/// Czeka na cały PID w pliku: powłoka tworzy plik, zanim go zapisze.
fn wait_for_pid(path: &Path) -> u32 {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let text = std::fs::read_to_string(path).unwrap_or_default();
        if let (true, Ok(pid)) = (text.ends_with('\n'), text.trim().parse()) {
            return pid;
        }
        assert!(Instant::now() < deadline, "nie wystartował: {path:?}");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn an_engine_that_died_starts_again_and_the_sentence_is_not_lost() {
    let dir = temp_dir("revive-gpu");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (1, Fault::Crash), free_card);
    let mut stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    assert_eq!(
        stt.transcribe(&[0.1; 1600], "fr"),
        Ok("Le Seigneur".to_string())
    );
    assert!(engines.all_running());
    wait_for_pid(&gpu_pid);
    assert!(!cpu_pid.exists(), "karta ma miejsce");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_engine_moves_to_the_processor_when_the_card_is_full() {
    let dir = temp_dir("revive-cpu");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (1, Fault::Crash), full_card);
    let mut stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    assert_eq!(
        stt.transcribe(&[0.1; 1600], "fr"),
        Ok("Le Seigneur".to_string())
    );
    wait_for_pid(&cpu_pid);
    assert!(!gpu_pid.exists(), "karta jest pełna");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Na procesorze słucha inny serwer niż na karcie, a zdanie ma przetrwać zmianę (ADR-0160).
#[test]
fn a_sentence_survives_the_change_of_the_server_after_the_card_failed() {
    let dir = temp_dir("revive-other-server");
    let (mut engines, _, cpu_pid) = crashed_stt(&dir, (1, Fault::Replaced), full_card);
    let mut stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    let heard = Ok("Le Seigneur".to_string());
    assert_eq!(stt.transcribe(&[0.1; 1600], "fr"), heard);
    wait_for_pid(&cpu_pid);
    assert_eq!(stt.transcribe(&[0.1; 1600], "fr"), heard, "następne zdanie");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_engine_moves_to_the_processor_when_shared_memory_is_unknown() {
    let dir = temp_dir("revive-unread");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (1, Fault::Crash), unread_mac);
    let mut stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    assert!(stt.transcribe(&[0.1; 1600], "fr").is_ok());
    wait_for_pid(&cpu_pid);
    assert!(!gpu_pid.exists(), "brak odczytu to nie wolna karta");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Windows nie zgłasza braku pamięci karty, tylko zwalnia silnik (ADR-0142).
#[test]
fn a_slow_engine_leaves_the_card_once_even_when_it_has_room() {
    let dir = temp_dir("leave-card");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (0, Fault::Crash), free_card);
    let engine = engines.engine("stt").unwrap().clone();
    assert!(engine.leave_card());
    wait_for_pid(&cpu_pid);
    assert!(!gpu_pid.exists(), "karta zwolniona");
    assert!(!engine.leave_card(), "drugi raz nie ma dokąd");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_translator_leaves_the_card_after_three_slow_answers() {
    let dir = temp_dir("slow-translator");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (3, Fault::Slow), free_card);
    let mut translator =
        LlamaServerTranslator::reviving(engines.engine("stt").unwrap().clone(), "mt");
    for _ in 0..3 {
        let _ = translator.translate("Bonjour", "fr", "pl");
        assert!(!cpu_pid.exists(), "trzecie zdanie nie czeka na zmianę");
    }
    let _ = translator.translate("Bonjour", "fr", "pl");
    wait_for_pid(&cpu_pid);
    assert!(!gpu_pid.exists(), "karta zwolniona");
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_second_crash_on_the_card_moves_the_engine_to_the_processor() {
    let dir = temp_dir("revive-twice");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (1, Fault::Crash), free_card);
    let engine = engines.engine("stt").unwrap().clone();
    assert!(engine.revive());
    kill(&wait_for_pid(&gpu_pid).to_string());
    while engines.all_running() {
        thread::sleep(Duration::from_millis(10));
    }
    assert!(engine.revive());
    wait_for_pid(&cpu_pid);
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_running_engine_that_keeps_answering_with_errors_is_started_again() {
    let dir = temp_dir("revive-broken");
    let (mut engines, gpu_pid, _) = crashed_stt(&dir, (2, Fault::BadAnswer), free_card);
    let mut stt = WhisperServerStt::reviving(engines.engine("stt").unwrap().clone());
    let first = stt.transcribe(&[0.1; 1600], "fr");
    assert!(matches!(first, Err(EngineError::Failed(_))), "{first:?}");
    assert_eq!(
        stt.transcribe(&[0.1; 1600], "fr"),
        Ok("Le Seigneur".to_string())
    );
    wait_for_pid(&gpu_pid);
    engines.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_stopped_set_does_not_come_back() {
    let dir = temp_dir("revive-stopped");
    let (mut engines, gpu_pid, cpu_pid) = crashed_stt(&dir, (1, Fault::Crash), free_card);
    let engine = engines.engine("stt").unwrap().clone();
    engines.stop();
    assert!(!engine.revive());
    assert!(!gpu_pid.exists() && !cpu_pid.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

/// Głos, który zawodzi tyle razy, ile mu kazano, i liczy wywołania.
struct Voice {
    failures: u32,
    sample: f32,
    calls: Arc<AtomicU32>,
}

impl Tts for Voice {
    fn synthesize(&mut self, _: &str, _: &str) -> Result<Vec<f32>, EngineError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.failures > 0 {
            self.failures -= 1;
            return Err(EngineError::Failed("brak pamięci karty".to_string()));
        }
        Ok(vec![self.sample])
    }
}

fn voice_failing(failures: u32) -> (BackupVoice, Arc<AtomicU32>, Arc<AtomicBool>) {
    let calls = Arc::new(AtomicU32::new(0));
    let main = Voice {
        failures,
        sample: 1.0,
        calls: Arc::clone(&calls),
    };
    let load = || {
        Ok(Box::new(Voice {
            failures: 0,
            sample: 2.0,
            calls: Arc::default(),
        }) as Box<dyn Tts + Send>)
    };
    let moved = Arc::<AtomicBool>::default();
    let voice = BackupVoice::new(Box::new(main), Box::new(load), Arc::clone(&moved));
    (voice, calls, moved)
}

#[test]
fn a_sentence_the_card_cannot_speak_is_spoken_by_the_processor() {
    let (mut voice, _, moved) = voice_failing(1);
    assert_eq!(voice.synthesize("Pan z wami", "pl"), Ok(vec![2.0]));
    assert_eq!(voice.synthesize("I z duchem", "pl"), Ok(vec![1.0]));
    assert!(!moved.load(Ordering::SeqCst));
}

#[test]
fn a_voice_that_keeps_failing_is_not_asked_again() {
    let (mut voice, calls, moved) = voice_failing(u32::MAX);
    for _ in 0..4 {
        assert_eq!(voice.synthesize("Pan z wami", "pl"), Ok(vec![2.0]));
    }
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert!(moved.load(Ordering::SeqCst));
}

fn kill(pid: &str) {
    #[cfg(windows)]
    let mut command = std::process::Command::new("taskkill");
    #[cfg(windows)]
    command.args(["/F", "/PID", pid]);
    #[cfg(not(windows))]
    let mut command = std::process::Command::new("kill");
    #[cfg(not(windows))]
    command.args(["-9", pid]);
    assert!(command.status().unwrap().success());
}

fn temp_dir(name: &str) -> PathBuf {
    // Katalog w target/: środowisko testowe może blokować zapis w %TEMP%.
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join(format!("test-tmp-665-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Skrypt sidecara: zapisuje PID, potem długo śpi.
fn fake_sidecar(dir: &Path, pid_file: &Path) -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    {
        let script = dir.join("fake_sidecar.ps1");
        std::fs::write(
            &script,
            "$PID | Out-File -FilePath $args[0] -Encoding ascii\r\nStart-Sleep -Seconds 30\r\n",
        )
        .unwrap();
        (
            PathBuf::from("powershell"),
            vec![
                "-NoProfile".to_string(),
                "-NonInteractive".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-File".to_string(),
                script.display().to_string(),
                pid_file.display().to_string(),
            ],
        )
    }
    #[cfg(not(windows))]
    {
        // Skrypt czyta /bin/sh. Wykonanie świeżo zapisanego pliku bywa odrzucane na Linuksie
        // (ETXTBSY), gdy równoległy test w tym momencie robi `fork`.
        let script = dir.join("fake_sidecar.sh");
        std::fs::write(
            &script,
            format!("echo $$ > '{}'\nexec sleep 30\n", pid_file.display()),
        )
        .unwrap();
        (PathBuf::from("/bin/sh"), vec![script.display().to_string()])
    }
}

/// Proces, który kończy się natychmiast.
fn exiting_process() -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    {
        (
            PathBuf::from("cmd"),
            vec!["/C".into(), "exit".into(), "0".into()],
        )
    }
    #[cfg(not(windows))]
    {
        (PathBuf::from("/bin/sh"), vec!["-c".into(), "exit 0".into()])
    }
}

fn process_exists(pid: u32) -> bool {
    #[cfg(unix)]
    {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
    #[cfg(windows)]
    {
        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!("exit [int]([bool](Get-Process -Id {pid} -ErrorAction SilentlyContinue))"),
            ])
            .status()
            .map(|status| !status.success())
            .unwrap_or(false)
    }
}
