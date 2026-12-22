//! Pilnowanie procesów potomnych, żeby nie przeżyły zakończenia aplikacji (issue #687).
//!
//! Windows: jeden procesowy Job Object z `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, którego
//! uchwyt nigdy nie jest zamykany — zamyka go system przy śmierci procesu i zabija dzieci.
//! Linux: `PR_SET_PDEATHSIG = SIGKILL` w `pre_exec` i sprawdzenie `getppid()` zaraz po nim,
//! żeby zamknąć wyścig, gdy rodzic umarł między `fork` a `prctl`. `PDEATHSIG` reaguje na
//! zakończenie **wątku**, który wywołał `fork`, a nie całego procesu, więc na Linuksie
//! potomka tworzy dedykowany, długo żyjący wątek tego modułu — wywołania z Tauri, potoku
//! i lokalnych silników mogą pochodzić z krótkotrwałych wątków.
//! macOS nie ma odpowiednika Job Objecta ani `PDEATHSIG`; zachowanie jest tam bez zmian,
//! a proces potomny trzeba zamknąć ręcznie (`Drop` / `stop`).

use std::process::{Child, Command};

/// Uruchamia proces potomny z zabezpieczeniem, żeby nie przeżył aplikacji.
///
/// Na Windows dodatkowo nakłada `CREATE_NO_WINDOW`. Błąd utworzenia Job Objecta albo
/// przypisania do niego procesu nie przerywa transmisji: dziecko zostaje zwrócone
/// (`Drop` nadal je zabija), a ostrzeżenie bez argumentów polecenia trafia raz na stderr.
/// Na macOS brak zabezpieczenia systemowego — patrz opis modułu.
pub fn spawn_guarded(mut command: Command) -> std::io::Result<Child> {
    crate::local_adapters::hide_console(&mut command);
    #[cfg(windows)]
    {
        let child = command.spawn()?;
        windows_job::guard(&child);
        Ok(child)
    }
    #[cfg(target_os = "linux")]
    {
        linux::spawn(command)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        command.spawn()
    }
}

#[cfg(windows)]
mod windows_job {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// Uchwyt Job Objecta żyje przez cały proces (celowo nigdy nie zamykany).
    struct JobHandle(HANDLE);

    // SAFETY: uchwyt Job Objecta jest niezmienny i ważny aż do śmierci procesu;
    // system może go używać z wielu wątków.
    unsafe impl Send for JobHandle {}
    // SAFETY: jak wyżej — operacje na uchwycie są bezpieczne z wielu wątków.
    unsafe impl Sync for JobHandle {}

    static JOB: OnceLock<Option<JobHandle>> = OnceLock::new();
    static WARNED: AtomicBool = AtomicBool::new(false);

    fn warn_once(what: &str, code: u32) {
        if !WARNED.swap(true, Ordering::Relaxed) {
            eprintln!(
                "child_guard: {what} nie powiódł się (kod {code}); procesy potomne mogą przeżyć aplikację"
            );
        }
    }

    fn job() -> Option<HANDLE> {
        JOB.get_or_init(|| {
            // SAFETY: CreateJobObjectW z pustymi atrybutami i nazwą tworzy anonimowy
            // Job Object; zwrócony uchwyt jest własnością procesu.
            let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            if handle.is_null() {
                // SAFETY: GetLastError tylko czyta kod błędu bieżącego wątku.
                let code = unsafe { GetLastError() };
                warn_once("utworzenie Job Objecta", code);
                return None;
            }
            // SAFETY: JOBOBJECT_EXTENDED_LIMIT_INFORMATION to struktura POD wypełniana
            // zerami, więc wszystkie zera są poprawną wartością.
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: wskaźnik wskazuje na zainicjalizowaną strukturę o podanym rozmiarze,
            // a `handle` jest ważnym uchwytem Job Objecta.
            let configured = unsafe {
                SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast::<c_void>(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )
            };
            if configured == 0 {
                // SAFETY: GetLastError tylko czyta kod błędu bieżącego wątku.
                let code = unsafe { GetLastError() };
                // SAFETY: zamykamy uchwyt, którego nie udało się skonfigurować.
                unsafe {
                    CloseHandle(handle);
                }
                warn_once("ustawienie limitu Job Objecta", code);
                return None;
            }
            Some(JobHandle(handle))
        })
        .as_ref()
        .map(|job| job.0)
    }

    pub(super) fn guard(child: &Child) {
        let Some(job) = job() else {
            return;
        };
        // SAFETY: `child` jest żywym procesem, a `job` ważnym uchwytem Job Objecta;
        // uchwyt procesu pozostaje własnością `Child`.
        let assigned = unsafe { AssignProcessToJobObject(job, child.as_raw_handle()) };
        if assigned == 0 {
            // SAFETY: GetLastError tylko czyta kod błędu bieżącego wątku.
            let code = unsafe { GetLastError() };
            warn_once("przypisanie procesu do Job Objecta", code);
        }
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::io;
    use std::os::unix::process::CommandExt;
    use std::process::{Child, Command};
    use std::sync::{Mutex, OnceLock, mpsc};
    use std::thread;

    struct Request {
        command: Command,
        reply: mpsc::SyncSender<io::Result<Child>>,
    }

    static WORKER: OnceLock<Option<Mutex<mpsc::Sender<Request>>>> = OnceLock::new();

    fn worker() -> Option<&'static Mutex<mpsc::Sender<Request>>> {
        WORKER
            .get_or_init(|| {
                let (sender, receiver) = mpsc::channel::<Request>();
                let started = thread::Builder::new()
                    .name("child-guard-spawn".into())
                    .spawn(move || {
                        while let Ok(Request { command, reply }) = receiver.recv() {
                            let mut command = command;
                            configure_pdeathsig(&mut command);
                            let _ = reply.send(command.spawn());
                        }
                    });
                match started {
                    Ok(_handle) => Some(Mutex::new(sender)),
                    Err(_) => None,
                }
            })
            .as_ref()
    }

    /// Ustawia `PR_SET_PDEATHSIG = SIGKILL` w dziecku i sprawdza, czy rodzic nadal żyje.
    fn configure_pdeathsig(command: &mut Command) {
        let parent = std::process::id() as libc::pid_t;
        let setup = move || -> io::Result<()> {
            // SAFETY: `prctl` z PR_SET_PDEATHSIG przyjmuje sygnał jako wartość całkowitą;
            // wywołanie jest async-signal-safe i wykonuje się w dziecku po `fork`.
            if unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) } != 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: `getppid` tylko czyta pid rodzica i jest async-signal-safe.
            if unsafe { libc::getppid() } != parent {
                // Rodzic umarł między fork a prctl, więc sygnał już nie przyjdzie.
                return Err(io::Error::from_raw_os_error(libc::ESRCH));
            }
            Ok(())
        };
        // SAFETY: domknięcie w `pre_exec` woła wyłącznie async-signal-safe funkcje
        // (`prctl`, `getppid`) i zwraca błąd bez alokacji; std zamyka wtedy dziecko.
        unsafe {
            command.pre_exec(setup);
        }
    }

    pub(super) fn spawn(command: Command) -> io::Result<Child> {
        let Some(worker) = worker() else {
            let mut command = command;
            configure_pdeathsig(&mut command);
            return command.spawn();
        };
        let (reply, response) = mpsc::sync_channel(1);
        let sender = worker.lock().unwrap_or_else(|error| error.into_inner());
        sender
            .send(Request { command, reply })
            .map_err(|_| io::Error::other("wątek child_guard zakończony"))?;
        drop(sender);
        response
            .recv()
            .map_err(|_| io::Error::other("brak odpowiedzi od wątku child_guard"))?
    }
}
