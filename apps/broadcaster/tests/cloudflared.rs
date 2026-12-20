use broadcaster::cloudflared::{Cloudflared, CloudflaredError};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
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
    let tunnel = Cloudflared::start(&script, "http://127.0.0.1:12345", Duration::from_secs(5))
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
    );
    assert!(
        matches!(result, Err(CloudflaredError::Spawn(_))),
        "{result:?}"
    );
}
