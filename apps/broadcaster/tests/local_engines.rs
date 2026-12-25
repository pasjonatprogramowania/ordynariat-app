//! Testy cyklu życia lokalnych silników (ADR-0116): bez sieci, z wstrzykiwanym zegarem.

use broadcaster::local_adapters::{
    EngineCommand, EngineModels, EnginePaths, GpuStatus, LocalEngines, SidecarProcess, WaitPolicy,
    free_local_port,
};
use broadcaster::pipeline::EngineError;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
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
fn start_requires_gpu_before_spawning() {
    let missing = GpuStatus {
        available: false,
        name: None,
        reason: "brak karty NVIDIA".to_string(),
    };
    let paths = EnginePaths {
        stt: PathBuf::from("whisper-server"),
        mt: PathBuf::from("llama-server"),
        tts: PathBuf::from("tts-server"),
    };
    let models = EngineModels {
        denoiser: PathBuf::from("dpdfnet4.onnx"),
        stt: PathBuf::from("ggml-small.bin"),
        mt: PathBuf::from("mt.gguf"),
        tts: PathBuf::from("tts.gguf"),
        tts_codec: PathBuf::from("codec.gguf"),
    };
    let error = LocalEngines::start(&paths, &models, &missing, &NEVER).unwrap_err();
    assert!(
        matches!(error, EngineError::Unavailable(ref why) if why.starts_with("brak GPU: brak karty NVIDIA")),
        "{error:?}"
    );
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
