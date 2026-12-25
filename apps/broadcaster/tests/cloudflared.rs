use broadcaster::cloudflared::{Cloudflared, CloudflaredError};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// Na Linuxie równoległy zapis skryptu i spawn innego testu daje ETXTBSY.
static SPAWN_LOCK: Mutex<()> = Mutex::new(());

fn temp_script(name: &str, body: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("cloudflared-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    #[cfg(windows)]
    {
        let path = dir.join("fake.cmd");
        fs::write(&path, format!("@echo off\r\n{body}\r\n")).unwrap();
        path
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("fake.sh");
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        path
    }
}

#[cfg(windows)]
const PRINT_URL: &str = "echo https://fake-tunnel-1.trycloudflare.com 1>&2";
#[cfg(unix)]
const PRINT_URL: &str = "echo https://fake-tunnel-1.trycloudflare.com >&2";

#[cfg(windows)]
const SLEEP_WITHOUT_URL: &str = "ping -n 4 127.0.0.1 >NUL";
#[cfg(unix)]
const SLEEP_WITHOUT_URL: &str = "exec sleep 4";

#[test]
fn starts_tunnel_and_reads_public_url() {
    let _lock = SPAWN_LOCK.lock().unwrap();
    let script = temp_script("ok", PRINT_URL);
    let tunnel = Cloudflared::start(
        &script,
        "http://127.0.0.1:12345",
        Duration::from_secs(5),
        &AtomicBool::new(false),
    )
    .expect("tunel");
    assert_eq!(tunnel.url(), "https://fake-tunnel-1.trycloudflare.com");
    tunnel.stop();
}

#[test]
fn times_out_when_no_url_is_printed() {
    let _lock = SPAWN_LOCK.lock().unwrap();
    let script = temp_script("hang", SLEEP_WITHOUT_URL);
    let result = Cloudflared::start(
        &script,
        "http://127.0.0.1:12345",
        Duration::from_millis(200),
        &AtomicBool::new(false),
    );
    assert!(
        matches!(result, Err(CloudflaredError::Timeout)),
        "{result:?}"
    );
}

#[test]
fn missing_binary_is_an_error() {
    let _lock = SPAWN_LOCK.lock().unwrap();
    let result = Cloudflared::start(
        Path::new("missing-cloudflared-binary-for-test"),
        "http://127.0.0.1:12345",
        Duration::from_millis(200),
        &AtomicBool::new(false),
    );
    assert!(
        matches!(result, Err(CloudflaredError::Spawn(_))),
        "{result:?}"
    );
}

#[test]
fn cancel_stops_waiting_for_the_url() {
    let _lock = SPAWN_LOCK.lock().unwrap();
    let script = temp_script("cancel", SLEEP_WITHOUT_URL);
    let cancel = std::sync::Arc::new(AtomicBool::new(false));
    let setter = {
        let cancel = std::sync::Arc::clone(&cancel);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            cancel.store(true, Ordering::SeqCst);
        })
    };
    let began = std::time::Instant::now();
    let result = Cloudflared::start(
        &script,
        "http://127.0.0.1:12345",
        Duration::from_secs(10),
        &cancel,
    );
    setter.join().unwrap();
    assert!(
        matches!(result, Err(CloudflaredError::Cancelled)),
        "{result:?}"
    );
    // Czas obejmuje też start i zabicie procesu, na obciążonym Windows ponad 0,5 s. Skrypt żyje
    // ok. 3 s, a samą szybkość reakcji sprawdza `wait_for_url_observes_cancel_within_half_a_second`.
    assert!(
        began.elapsed() < Duration::from_secs(2),
        "anulowanie trwało {:?}",
        began.elapsed()
    );
}
