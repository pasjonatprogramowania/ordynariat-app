//! Diagnostyka zasobów: ile pamięci i procesora bierze program i co jest gdzie wczytane (ADR-0163).

use broadcaster::local_adapters::{LoadedEngine, output_in_time};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

/// Sterownik karty po awarii potrafi się zawiesić, a odczyt ma wtedy pokazać resztę.
const CARD_TIMEOUT: Duration = Duration::from_secs(3);

/// Co jest wczytane według kontrolera transmisji.
#[derive(Debug, Default)]
pub struct LoadedModels {
    /// Silniki jako osobne procesy.
    pub engines: Vec<LoadedEngine>,
    /// Modele, które liczy sam program.
    pub in_app: Vec<EngineUsage>,
    /// Czy silniki właśnie się wczytują.
    pub loading: bool,
}

/// Zużycie jednego wiersza tabeli: programu albo silnika.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Usage {
    pub ram_mib: u64,
    /// `None`, gdy system nie podaje pamięci karty dla procesu.
    pub vram_mib: Option<u64>,
    /// Procent całego procesora.
    pub cpu_percent: f32,
}

/// Silnik lokalny: co wczytał, gdzie liczy i ile bierze.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EngineUsage {
    /// Rola: `stt`, `mt`, `tts` albo `denoiser`.
    pub name: &'static str,
    pub model: Option<String>,
    pub on_gpu: bool,
    /// `None`, gdy silnik liczy program nadawcy albo jego proces właśnie nie działa.
    pub usage: Option<Usage>,
    /// Czy liczy go sam program; pamięć jest wtedy w wierszu programu.
    pub in_app: bool,
}

/// Cała karta, razem z innymi programami.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CardUsage {
    pub name: String,
    pub used_mib: u64,
    pub total_mib: u64,
    pub percent: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ResourcesDto {
    /// Okno i programy pomocnicze, bez silników.
    pub app: Usage,
    pub engines: Vec<EngineUsage>,
    /// Czy silniki się wczytują; ich pamięć jest na razie w `app`.
    pub engines_loading: bool,
    /// Program razem z silnikami.
    pub total: Usage,
    pub ram_used_mib: u64,
    pub ram_total_mib: u64,
    pub card: Option<CardUsage>,
}

/// Proces z listy systemowej.
#[derive(Debug, Clone, Copy)]
struct Process {
    pid: u32,
    parent: Option<u32>,
    ram_mib: u64,
    cpu_percent: f32,
}

/// Czy `pid` to `root` albo jego potomek. Licznik kroków chroni przed pętlą, bo system
/// używa numerów procesów ponownie.
fn belongs_to(pid: u32, root: u32, parents: &HashMap<u32, Option<u32>>) -> bool {
    let mut current = Some(pid);
    for _ in 0..16 {
        match current {
            Some(pid) if pid == root => return true,
            Some(pid) => current = parents.get(&pid).copied().flatten(),
            None => return false,
        }
    }
    false
}

/// Suma zużycia wybranych procesów.
fn sum<'a>(
    processes: impl Iterator<Item = &'a Process>,
    vram: Option<&HashMap<u32, u64>>,
) -> Usage {
    let mut usage = Usage {
        vram_mib: vram.map(|_| 0),
        ..Usage::default()
    };
    for process in processes {
        usage.ram_mib += process.ram_mib;
        usage.cpu_percent += process.cpu_percent;
        if let (Some(total), Some(vram)) = (&mut usage.vram_mib, vram) {
            *total += vram.get(&process.pid).copied().unwrap_or(0);
        }
    }
    usage
}

/// Dzieli procesy programu między silniki i resztę (okno, tunel, koder).
fn split(
    own: u32,
    processes: &[Process],
    loaded: Vec<LoadedEngine>,
    in_app: Vec<EngineUsage>,
    vram: Option<&HashMap<u32, u64>>,
) -> (Usage, Vec<EngineUsage>, Usage) {
    let parents: HashMap<u32, Option<u32>> = processes
        .iter()
        .map(|process| (process.pid, process.parent))
        .collect();
    let family: Vec<&Process> = processes
        .iter()
        .filter(|process| belongs_to(process.pid, own, &parents))
        .collect();
    let engine_pids: Vec<u32> = loaded.iter().filter_map(|engine| engine.pid).collect();
    let in_engine = |pid: u32| {
        engine_pids
            .iter()
            .any(|root| belongs_to(pid, *root, &parents))
    };
    // Karta bez własnej pamięci bierze RAM, więc liczba VRAM byłaby fałszywie mała.
    let shared = loaded.iter().any(|engine| engine.shared_memory);
    let vram = vram.filter(|_| !shared);
    let app = sum(
        family
            .iter()
            .copied()
            .filter(|process| !in_engine(process.pid)),
        vram,
    );
    let mut engines: Vec<EngineUsage> = loaded
        .into_iter()
        .map(|engine| EngineUsage {
            name: engine.name,
            model: engine.model,
            on_gpu: engine.on_gpu,
            usage: engine.pid.map(|root| {
                sum(
                    family
                        .iter()
                        .copied()
                        .filter(|process| belongs_to(process.pid, root, &parents)),
                    vram,
                )
            }),
            in_app: false,
        })
        .collect();
    engines.extend(in_app);
    (app, engines, sum(family.iter().copied(), vram))
}

/// Karta z odpowiedzi `nvidia-smi`: „nazwa, zajęte, całość, procent”; bierze pierwszą.
fn parse_card(output: &str) -> Option<CardUsage> {
    let mut fields = output.lines().next()?.rsplitn(4, ',').map(str::trim);
    let percent = fields.next()?.parse().ok();
    let total_mib = fields.next()?.parse().ok()?;
    let used_mib = fields.next()?.parse().ok()?;
    let name = fields.next().filter(|name| !name.is_empty())?.to_string();
    Some(CardUsage {
        name,
        used_mib,
        total_mib,
        percent,
    })
}

fn card() -> Option<CardUsage> {
    parse_card(&nvidia_smi(
        "--query-gpu=name,memory.used,memory.total,utilization.gpu",
    )?)
}

fn nvidia_smi(query: &str) -> Option<String> {
    let args = [query, "--format=csv,noheader,nounits"].map(String::from);
    output_in_time(Path::new("nvidia-smi"), &args, CARD_TIMEOUT)
}

/// Pamięć karty na proces z `nvidia-smi`. Windows podaje tam „[N/A]”.
#[cfg(any(test, target_os = "linux"))]
fn parse_process_vram(output: &str) -> HashMap<u32, u64> {
    output
        .lines()
        .filter_map(|line| {
            let (pid, used) = line.split_once(',')?;
            Some((pid.trim().parse().ok()?, used.trim().parse().ok()?))
        })
        .collect()
}

#[cfg(target_os = "linux")]
fn process_vram() -> Option<HashMap<u32, u64>> {
    nvidia_smi("--query-compute-apps=pid,used_memory").map(|output| parse_process_vram(&output))
}

/// Na Macu karta i procesor mają jedną pamięć, więc wszystko jest w RAM-ie.
#[cfg(target_os = "macos")]
fn process_vram() -> Option<HashMap<u32, u64>> {
    None
}

/// Numer procesu z nazwy licznika „pid_1234_luid_0x…_phys_0”.
#[cfg(any(test, windows))]
fn counter_pid(name: &str) -> Option<u32> {
    name.strip_prefix("pid_")?.split('_').next()?.parse().ok()
}

/// Pamięć karty na proces z liczników systemu, tych samych co w Menedżerze zadań.
#[cfg(windows)]
fn process_vram() -> Option<HashMap<u32, u64>> {
    use windows_sys::Win32::System::Performance::{
        PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_LARGE, PDH_HQUERY, PDH_MORE_DATA,
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
        PdhOpenQueryW,
    };
    struct Query(PDH_HQUERY);
    impl Drop for Query {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: uchwyt pochodzi z udanego `PdhOpenQueryW` i jest zamykany raz.
                unsafe { PdhCloseQuery(self.0) };
            }
        }
    }
    let path: Vec<u16> = "\\GPU Process Memory(*)\\Dedicated Usage\0"
        .encode_utf16()
        .collect();
    let mut query = Query(std::ptr::null_mut());
    let mut counter = std::ptr::null_mut();
    let (mut bytes, mut count) = (0u32, 0u32);
    // SAFETY: wskaźniki wskazują zmienne ważne przez całe wywołania, a ścieżka kończy się
    // zerem. Pierwsze pytanie o tablicę z pustym buforem podaje tylko potrzebny rozmiar.
    let sized = unsafe {
        PdhOpenQueryW(std::ptr::null(), 0, &mut query.0) == 0
            && PdhAddEnglishCounterW(query.0, path.as_ptr(), 0, &mut counter) == 0
            && PdhCollectQueryData(query.0) == 0
            && PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_LARGE,
                &mut bytes,
                &mut count,
                std::ptr::null_mut(),
            ) == PDH_MORE_DATA
    };
    if !sized {
        return None;
    }
    // Bufor mieści rekordy, a za nimi nazwy, więc liczy się w bajtach i ma ich wyrównanie.
    let mut items = vec![
        PDH_FMT_COUNTERVALUE_ITEM_W::default();
        (bytes as usize).div_ceil(size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>())
    ];
    // SAFETY: bufor ma co najmniej `bytes` bajtów i wyrównanie rekordu.
    let read = unsafe {
        PdhGetFormattedCounterArrayW(
            counter,
            PDH_FMT_LARGE,
            &mut bytes,
            &mut count,
            items.as_mut_ptr(),
        )
    };
    if read != 0 {
        return None;
    }
    let mut vram = HashMap::new();
    for item in items.iter().take(count as usize) {
        // SAFETY: po udanym odczycie nazwa wskazuje tekst z zerem w buforze `items`,
        // a `PDH_FMT_LARGE` wypełnia pole `largeValue`.
        let (name, value) = unsafe {
            let length = (0..).take_while(|at| *item.szName.add(*at) != 0).count();
            let name = std::slice::from_raw_parts(item.szName, length);
            (
                String::from_utf16_lossy(name),
                item.FmtValue.Anonymous.largeValue,
            )
        };
        if let Some(pid) = counter_pid(&name) {
            // Proces ma osobny licznik na każdą kartę.
            *vram.entry(pid).or_insert(0u64) += value.max(0) as u64;
        }
    }
    vram.values_mut().for_each(|bytes| *bytes >>= 20);
    Some(vram)
}

/// Odczyt zasobów. Pamięta poprzedni odczyt, bo procent procesora to różnica dwóch.
#[derive(Default)]
pub struct Meter {
    system: System,
    /// Karta raz nie odpowiedziała na czas. Zawieszony proces może zostać mimo zabicia,
    /// więc program nie dokłada następnych.
    card_hung: bool,
}

impl Meter {
    pub fn read(&mut self, loaded: LoadedModels) -> ResourcesDto {
        let system = &mut self.system;
        system.refresh_memory();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_memory().with_cpu(),
        );
        let cores = std::thread::available_parallelism().map_or(1, usize::from) as f32;
        let processes: Vec<Process> = system
            .processes()
            .iter()
            // Na Linuksie wątki są na liście jako osobne wpisy z tą samą pamięcią.
            .filter(|(_, process)| process.thread_kind().is_none())
            .map(|(pid, process)| Process {
                pid: pid.as_u32(),
                parent: process.parent().map(Pid::as_u32),
                ram_mib: process.memory() >> 20,
                cpu_percent: process.cpu_usage() / cores,
            })
            .collect();
        let asked = Instant::now();
        let card = if self.card_hung { None } else { card() };
        self.card_hung |= asked.elapsed() >= CARD_TIMEOUT;
        // Na Linuksie oba odczyty daje `nvidia-smi`: gdy zawiódł, pusta lista nie znaczy zera.
        let vram = if cfg!(target_os = "linux") && card.is_none() {
            None
        } else {
            process_vram()
        };
        let (app, engines, total) = split(
            std::process::id(),
            &processes,
            loaded.engines,
            loaded.in_app,
            vram.as_ref(),
        );
        ResourcesDto {
            app,
            engines,
            engines_loading: loaded.loading,
            total,
            ram_used_mib: system.used_memory() >> 20,
            ram_total_mib: system.total_memory() >> 20,
            card,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(pid: u32, parent: u32, ram_mib: u64) -> Process {
        Process {
            pid,
            parent: Some(parent),
            ram_mib,
            cpu_percent: 1.0,
        }
    }

    #[test]
    fn engines_are_counted_apart_from_the_window_and_foreign_programs() {
        let processes = [
            process(10, 1, 100),
            process(11, 10, 200),   // okno
            process(20, 10, 1000),  // silnik
            process(21, 20, 5),     // jego konsola
            process(99, 1, 50_000), // obcy program
        ];
        let engine = |pid| LoadedEngine {
            name: "mt",
            model: Some("mt.gguf".into()),
            on_gpu: true,
            shared_memory: false,
            pid,
        };
        let vram = HashMap::from([(20, 2_000), (11, 30), (99, 700)]);
        let (app, engines, total) =
            split(10, &processes, vec![engine(Some(20))], vec![], Some(&vram));
        assert_eq!((app.ram_mib, app.vram_mib), (300, Some(30)));
        let usage = engines[0].usage.as_ref().unwrap();
        assert_eq!((usage.ram_mib, usage.vram_mib), (1005, Some(2_000)));
        assert_eq!((total.ram_mib, total.vram_mib), (1305, Some(2_030)));
        assert_eq!(total.cpu_percent, 4.0);

        let (_, engines, total) = split(10, &processes, vec![engine(None)], vec![], None);
        assert_eq!(engines[0].usage, None, "silnik się wznawia");
        assert_eq!(total.vram_mib, None, "nieznane to nie zero");

        let integrated = LoadedEngine {
            shared_memory: true,
            ..engine(Some(20))
        };
        let (app, engines, total) = split(10, &processes, vec![integrated], vec![], Some(&vram));
        assert_eq!(app.vram_mib, None);
        assert_eq!(engines[0].usage.as_ref().unwrap().vram_mib, None);
        assert_eq!(total.vram_mib, None, "karta bierze RAM");
    }

    #[test]
    fn reused_process_numbers_do_not_loop() {
        let parents = HashMap::from([(1, Some(2)), (2, Some(1))]);
        assert!(!belongs_to(1, 10, &parents));
    }

    #[test]
    fn card_and_process_memory_are_read_from_system_tools() {
        let card = parse_card("NVIDIA GeForce RTX 4060, 1435, 8192, 3\r\nInna, 1, 2, 3").unwrap();
        assert_eq!(card.name, "NVIDIA GeForce RTX 4060");
        assert_eq!((card.used_mib, card.total_mib), (1435, 8192));
        assert_eq!(card.percent, Some(3));
        assert_eq!(parse_card("Karta, 1, 2, [N/A]").unwrap().percent, None);
        assert_eq!(parse_card("NVIDIA-SMI has failed"), None);
        assert_eq!(parse_card(""), None);
        assert_eq!(
            parse_process_vram("12, 400\n13, [N/A]\n"),
            HashMap::from([(12, 400)])
        );
        assert_eq!(counter_pid("pid_1234_luid_0x0_0x1_phys_0"), Some(1234));
        assert_eq!(counter_pid("_Total"), None);
    }

    /// Prawdziwy odczyt na każdym systemie z CI, także bez karty.
    #[test]
    fn this_program_uses_some_memory() {
        let usage = Meter::default().read(LoadedModels::default());
        assert!(usage.app.ram_mib > 0);
        assert!(usage.ram_total_mib >= usage.ram_used_mib && usage.ram_used_mib > 0);
    }
}
