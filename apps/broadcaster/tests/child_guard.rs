//! Testy pilnowania procesów potomnych (issue #687): prawdziwe procesy, bez sieci.
//!
//! Test nadrzędny uruchamia ponownie ten sam plik testowy jako „hosta”, który tworzy
//! długo żyjące dziecko i wypisuje jego pid; potem zabija hosta i sprawdza, że dziecko
//! zniknęło razem z nim.

#![cfg(any(windows, target_os = "linux"))]

use broadcaster::child_guard::spawn_guarded;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const HOST_ENV: &str = "BROADCASTER_CHILD_GUARD_HOST";
const HOST_TEST: &str = "host_spawns_grandchild_and_waits";
const PID_PREFIX: &str = "GRANDCHILD_PID=";

/// Długo żyjące dziecko hosta (bez sieci).
fn long_child_command() -> Command {
    #[cfg(windows)]
    {
        let mut command = Command::new("ping");
        command.args(["-n", "60", "127.0.0.1"]);
        command.stdout(Stdio::null());
        command
    }
    #[cfg(target_os = "linux")]
    {
        let mut command = Command::new("sleep");
        command.arg("60");
        command.stdout(Stdio::null());
        command
    }
}

/// Pilnuje, żeby test w razie paniki posprzątał po sobie proces potomny.
struct KillOnDrop {
    pid: u32,
    armed: bool,
}

impl Drop for KillOnDrop {
    fn drop(&mut self) {
        if self.armed {
            kill_process(self.pid);
        }
    }
}

/// Host: tworzy długo żyjące dziecko przez `spawn_guarded`, wypisuje jego pid i czeka.
/// Zwykły przebieg tego testu nic nie robi — działa tylko z ustawioną zmienną środowiskową.
#[test]
fn host_spawns_grandchild_and_waits() {
    if std::env::var_os(HOST_ENV).is_none() {
        return;
    }
    let mut child = spawn_guarded(long_child_command()).expect("spawn dziecka w hoście");
    println!("{PID_PREFIX}{}", child.id());
    let _ = std::io::stdout().flush();
    let _ = child.wait();
}

/// Uruchamia hosta i czyta z jego wyjścia pid dziecka.
fn spawn_host() -> (Child, u32) {
    let exe = std::env::current_exe().expect("current_exe");
    let mut host = Command::new(exe)
        .args(["--exact", HOST_TEST, "--nocapture", "--test-threads=1"])
        .env(HOST_ENV, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("start hosta");
    let stdout = host.stdout.take().expect("stdout hosta");
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // Harness wypisuje „test nazwa ... ” bez nowej linii, więc pid może stać w środku.
            if let Some((_, rest)) = line.split_once(PID_PREFIX) {
                let pid = rest
                    .split_whitespace()
                    .next()
                    .and_then(|value| value.parse::<u32>().ok());
                let _ = tx.send(pid);
                break;
            }
        }
    });
    match rx.recv_timeout(Duration::from_secs(10)) {
        Ok(Some(pid)) => (host, pid),
        other => {
            let _ = host.kill();
            let _ = host.wait();
            panic!("host nie wypisał pidu dziecka: {other:?}");
        }
    }
}

#[test]
fn grandchild_does_not_outlive_killed_host() {
    let (mut host, pid) = spawn_host();
    let mut guard = KillOnDrop { pid, armed: true };
    if !process_alive(pid) {
        let _ = host.kill();
        let _ = host.wait();
        panic!("dziecko {pid} nie żyje jeszcze przed zabiciem hosta");
    }
    host.kill().expect("zabicie hosta");
    host.wait().expect("czekanie na hosta");
    let deadline = Instant::now() + Duration::from_secs(10);
    while process_alive(pid) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(50));
    }
    if process_alive(pid) {
        kill_process(pid);
        guard.armed = false;
        panic!("proces potomny {pid} przeżył zabicie hosta");
    }
    guard.armed = false;
}

#[test]
fn child_spawned_from_finished_thread_stays_alive() {
    let (tx, rx) = mpsc::channel();
    let worker = thread::spawn(move || {
        let child = spawn_guarded(long_child_command()).expect("spawn z wątku");
        let _ = tx.send(child);
    });
    worker.join().expect("wątek ze spawnem");
    let mut child = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("dziecko z wątku");
    thread::sleep(Duration::from_millis(300));
    let alive = matches!(child.try_wait(), Ok(None));
    let _ = child.kill();
    let _ = child.wait();
    assert!(alive, "dziecko zakończonego wątku nie żyje");
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
    };
    // SAFETY: OpenProcess tylko odpytuje system o uchwyt do procesu o podanym pid.
    let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    if handle.is_null() {
        return false;
    }
    // SAFETY: `handle` jest ważnym uchwytem zwróconym przez OpenProcess.
    let wait = unsafe { WaitForSingleObject(handle, 0) };
    // SAFETY: zamykamy uchwyt, który sami otworzyliśmy.
    unsafe {
        CloseHandle(handle);
    }
    wait == WAIT_TIMEOUT
}

#[cfg(windows)]
fn kill_process(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_TERMINATE, TerminateProcess};
    // SAFETY: OpenProcess tylko odpytuje system o uchwyt do procesu o podanym pid.
    let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
    if handle.is_null() {
        return;
    }
    // SAFETY: `handle` jest ważnym uchwytem z prawem PROCESS_TERMINATE.
    unsafe {
        TerminateProcess(handle, 1);
        CloseHandle(handle);
    }
}

#[cfg(target_os = "linux")]
fn process_alive(pid: u32) -> bool {
    let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else {
        return false;
    };
    let state = stat
        .rsplit_once(')')
        .and_then(|(_, rest)| rest.split_whitespace().next());
    !matches!(state, Some("Z" | "X"))
}

#[cfg(target_os = "linux")]
fn kill_process(pid: u32) {
    // SAFETY: wysyłamy SIGKILL do procesu utworzonego przez ten test.
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGKILL);
    }
}
