# ADR-0163: Diagnostyka zasobów w programie nadawcy

- **Status:** Proponowany
- **Data:** 2026-12-31
- **Decydenci:** właściciel produktu (zlecenie), agent; akceptacja w PR
- **Dotyczy:** `apps/broadcaster-desktop`, `apps/broadcaster/src/local_adapters.rs`

## Kontekst

Właściciel chce widzieć w oknie nadawcy, ile RAM-u i pamięci karty (VRAM) bierze program, które modele są wczytane i gdzie liczą. Do tej pory pokazywał to tylko Menedżer zadań, osobno dla każdego procesu.

## Decyzja

1. **Nowa sekcja „Zużycie zasobów komputera”** w oknie. Odczyt idzie co 3 s i tylko przy otwartej sekcji. Na odpowiedź karty czeka najwyżej 3 s. Karty, która raz nie odpowiedziała, program nie pyta do ponownego uruchomienia.
2. **RAM i procesor podaje biblioteka `sysinfo` 0.38** (MIT), z samą cechą `system`. Program sumuje swój proces i potomne, a silniki pokazuje osobno.
3. **VRAM na proces:** w Windows licznik systemowy „GPU Process Memory”, ten sam co w Menedżerze zadań, bo `nvidia-smi` podaje tam „[N/A]”. W Linuksie `nvidia-smi`. Na Macu pamięć jest wspólna, więc VRAM nie ma osobnej liczby.
4. **Nazwa modelu pochodzi z polecenia, którym silnik ruszył**, więc po awarii widać model zapasowy, a nie planowany.
5. **Nieznana wartość znika**, zamiast udawać zero.
6. Dane zostają w oknie. Nie trafiają do dziennika sesji ani do internetu.

## Pomiar (2026-12-31)

Prawdziwy program i silniki, RTX 3070 Ti 8 GB. VRAM w oknie i w liczniku systemu: rozpoznawanie 921 MB, tłumaczenie 2,1 GB, głos 1,5 GB. Jeden odczyt trwa od 0,1 do 0,7 s, zależnie od tego, jak szybko odpowie `nvidia-smi`; okno na niego nie czeka.

## Konsekwencje

### Pozytywne

- Widać od razu, czy brakuje pamięci i czy silnik przeszedł z karty na procesor.

### Negatywne / koszty

- Trzy nowe pakiety w `Cargo.lock` programu (`sysinfo`, `ntapi`, `objc2-io-kit`).
- `sysinfo` od wersji 0.39 wymaga Rusta 1.95, a program deklaruje 1.92, więc zostaje 0.38.
- Karty AMD i Intel nie mają liczb dla całej karty, bo podaje je tylko `nvidia-smi`.
- Na Macu okno rysują procesy systemu, których program nie widzi jako swoich, więc jego RAM jest tam zaniżony. Nie sprawdzono na Macu.
- Karta bez własnej pamięci (Mac, grafika zintegrowana) nie ma liczby VRAM, bo bierze RAM. Na grafice zintegrowanej w Windows zaniżona liczba znika dopiero po wczytaniu silników.
- W trakcie próby komputera odczyt stoi, żeby nie zakłócać pomiaru.
- Pamięci filtra szumu i głosu na procesorze nie da się oddzielić od pamięci programu.

## Rozważone alternatywy

| Alternatywa | Powód odrzucenia |
| --- | --- |
| Własny odczyt procesów bez biblioteki | Trzy osobne kody systemowe, w Windows ponad 80 linii `unsafe`. |
| Tylko `nvidia-smi` | W Windows nie podaje pamięci na proces. |

## Powiązane

- [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md), [ADR-0162](0162-dobor-modeli-na-procesorze.md)
