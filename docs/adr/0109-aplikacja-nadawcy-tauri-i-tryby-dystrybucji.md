# ADR-0109: Aplikacja nadawcy jako osobny podprojekt Tauri 2 z dwoma trybami dystrybucji i wydaniami po każdym merge

- **Status:** Proponowany
- **Data:** 2026-12-20
- **Zweryfikowano z kodem:** 2026-12-20
- **Decydenci:** właściciel (zlecenie w rozmowie: własne GUI, przełączanie trybów, wydania po merge), agent
- **Dotyczy:** [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0106](0106-zrodlo-modeli-nadawcy.md), [ADR-0107](0107-tryb-glosu-zywego-tlumacza.md), [ADR-0108](0108-metoda-doboru-ustawien-transmisji.md), `apps/broadcaster`, `apps/broadcaster-desktop`, `.github/workflows/broadcaster-desktop-release.yml`

## Kontekst

ADR-0105 zdecydował, że tłumaczenie mszy nadaje osobna aplikacja na komputerze organizatora, ale strumień idzie **wyłącznie przez Icecast na serwerze**, a pielgrzymi odbierają go z `/msza`. Właściciel chce, żeby aplikacja nadawcy:

1. miała **własne okno (Tauri 2)** i uruchamiała się niezależnie od serwera,
2. pozwalała ustawić **wszystko z GUI**: źródło dźwięku (mikrofon / USB / jack), sposób tłumaczenia (głos tłumacza / maszynowe lokalne / maszynowe online) i **dystrybucję** (serwer albo tunel Cloudflare),
3. była **osobnym podprojektem** w repozytorium, a nie modułem aplikacji webowej,
4. po każdym merge do `master` dostawała w GitHub Releases **instalatory dla Windows, Linux i macOS** (macOS bez podpisu).

Ograniczenia: brak jednego binarium działającego na wszystkich systemach; modele mają 3,45 GB i nie mieszczą się w instalatorze (ADR-0106); darmowy tunel Cloudflare daje losowy adres HTTPS i nie ma SLA; repozytorium dopuszcza w Rust tylko licencje permisywne (`deny.toml`), więc enkoder MP3 musi być osobnym procesem, nie wiązaniem LGPL.

## Decyzja

Przyjmujemy **osobny podprojekt `apps/broadcaster-desktop`** — aplikację Tauri 2 (Rust 2024 + statyczny interfejs HTML/CSS/JS) — który korzysta z biblioteki `apps/broadcaster`, oraz **dwa przełączalne tryby dystrybucji**: serwer (dotychczasowy Icecast) i tunel Cloudflare.

### 1. Podział na podprojekty

- `apps/broadcaster` — biblioteka rdzenia: VAD, cięcie na wypowiedzi, interfejsy `Stt`/`Translator`/`Tts`, kolejka, `Sink`, sesja. Bez zmian w kontraktach.
- `apps/broadcaster-desktop` — okno Tauri 2, ustawienia i sterowanie transmisją. Zależy od rdzenia przez `path = "../broadcaster"`; nie duplikuje logiki.
- Interfejs jest statyczny (`ui/`), bez kroku budowania frontendu; Tauri CLI buduje tylko `src-tauri`. Dzięki temu instalator nie wymaga Node.js w CI ani u użytkownika.

### 2. Ustawienia w GUI

Jedno miejsce, zapisywane w katalogu konfiguracji systemu (`settings.json`), z walidacją po stronie Rusta (enumy, nie dowolne stringi):

| Grupa | Wartości |
| --- | --- |
| Źródło dźwięku | `microphone`, `usb`, `jack` |
| Tłumaczenie | `voice` (głos tłumacza, ADR-0107), `machine_local`, `machine_online` |
| Dystrybucja | `server`, `tunnel` |

Klucze providerów i token nadawcy **nie** trafiają do `settings.json` — docelowo magazyn systemowy (Keychain / Credential Manager / Secret Service). Do czasu wdrożenia magazynu aplikacja nie zapisuje sekretów w pliku.

### 3. Dwa tryby dystrybucji

| Tryb | Ścieżka | Kto odbiera |
| --- | --- | --- |
| `server` | `Pipeline` → `IcecastSink` (HTTP `PUT` z tokenem nadawcy) → Icecast za Caddy `/live/` → `/msza` | pielgrzymi w aplikacji, jak w ADR-0105 |
| `tunnel` | `Pipeline` → `TunnelSink` (MP3 64 kb/s mono, fan-out) → wbudowany serwer HTTP na `127.0.0.1` → `cloudflared` → publiczny adres HTTPS → `/msza` z wpisanym adresem | pielgrzymi z dowolnej sieci |

- **MP3 64 kb/s mono** — ten sam kodek co w ADR-0105; enkoder jest osobnym procesem (sidecar), bo `deny.toml` nie dopuszcza wiązań LGPL. Wybór enkodera (ffmpeg z buildem LGPL albo inny) i zgodność licencyjna: osobne issue, przed dodaniem sidecara.
- **Adres tunelu** zawiera losowy token sesji w ścieżce (`/s/<token>/stream.mp3`), jest pokazywany w oknie razem z QR i **nie jest logowany ani wysyłany do API**. Serwer nasłuchuje tylko na `127.0.0.1`; `cloudflared` jest procesem potomnym i jest zatrzymywany razem z transmisją.
- **Jedna transmisja** — nadal obowiązuje `BroadcastSlot` (ADR-0105); oba tryby wykluczają się.
- **Przełączanie trybów** odbywa się tylko przy zatrzymanej transmisji: stop → zmiana sinka → start, z potwierdzeniem i krótką przerwą (1–2 s). Brak hot-swapu w środku wypowiedzi — wymiana sinka w trakcie gubiłaby dźwięk i stan kolejki.
- **Tryb `tunnel` w MVP** używa quick tunnel Cloudflare (losowy adres przy każdym starcie). Named tunnel z własną domeną jest opcjonalnym rozszerzeniem, nie warunkiem działania.

### 4. Odbiorca w aplikacji pielgrzyma

`/msza` dostaje wybór źródła: **Serwer** (dotychczasowy status + bilet) albo **Adres** (wpisany lub wklejony URL HTTPS z aplikacji nadawcy). Adres jest zapamiętywany lokalnie; nie trafia do API ani do logów. Skaner QR jest poza MVP.

### 5. Wydania po każdym merge

Workflow `.github/workflows/broadcaster-desktop-release.yml` uruchamia się po pushu do `master`, który zmienia `apps/broadcaster-desktop/**` lub sam workflow (albo ręcznie), i buduje na runnerach GitHuba:

| System | Artefakty | Podpis |
| --- | --- | --- |
| Windows | NSIS `.exe`, MSI | brak (MVP) |
| Linux | `.deb`, AppImage | brak |
| macOS | `.dmg` | brak (wymagane „Open Anyway”) |

Każdy przebieg tworzy **prerelease** z tagiem `broadcaster-desktop-v<wersja>-build.<run_number>`; historia wydań rośnie z każdym merge, a wersja w `tauri.conf.json` zmienia się świadomie osobnym commitem. Nie tworzymy wydań ręcznie i nie podnosimy tagów po merge.

### 6. Co pozostaje poza tą decyzją

- Przechwytywanie dźwięku (`cpal`), adaptery silników lokalnych i online, podgląd transkrypcji, parowanie tokenem i magazyn kluczy — kolejne issues części E.
- Auto-update aplikacji — dopiero po wprowadzeniu podpisywania; teraz aktualizacja przez pobranie nowego instalatora z Releases.
- Podpisywanie Windows i notaryzacja macOS — osobna decyzja, gdy będzie certyfikat.

## Konsekwencje

### Pozytywne

- Aplikacja działa niezależnie od serwera (tryb `tunnel`) i nadal ma niezawodny wariant serwerowy — organizator wybiera jeden przełącznikiem, bez dwóch aplikacji.
- Ustawienia są w jednym oknie i walidowane w Rust; nie ma ręcznego wpisywania parametrów w plikach.
- Każdy merge daje uruchamialne instalatory na trzy systemy — łatwiej testować z organizatorami i wracać do poprzedniej wersji.
- Brak modeli i sekretów w instalatorze; modele pobiera ADR-0106, sekrety pójdą do magazynu systemowego.

### Negatywne / koszty

- Quick tunnel ma losowy adres przy każdym starcie i nie ma SLA; przy braku internetu tryb `tunnel` nie działa (zostaje `server` albo LAN w przyszłości).
- Instalatory bez podpisu: Windows SmartScreen i macOS Gatekeeper wymagają ręcznego potwierdzenia — trzeba to opisać organizatorom.
- Trzy buildy w CI na każdy merge to ok. 15–20 minut runnerów; workflow nie jest wymaganym checkiem, więc nie blokuje merge.
- Dwa tryby dystrybucji podwajają macierz testów E2E odtwarzacza.
- Sidecar enkodera MP3 wymaga zgodności licencyjnej (LGPL) i pinowania wersji per system; to dodatkowa praca w issues, nie w tym ADR.
- Tauri dodaje zależność od WebView2 (Windows) i WebKitGTK (Linux) — instalator musi to uwzględnić.

### Neutralne

- Jeden kod, osobne instalatory per system; nie ma jednego pliku wykonywalnego na wszystkie systemy.
- Wersja aplikacji pozostaje `0.1.0` do świadomego podniesienia; numer przebiegu w tagu zapewnia unikalność wydań.
- Rdzeń `apps/broadcaster` pozostaje biblioteką bez GUI; GUI jest cienką warstwą konfiguracji i sterowania.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Jeden plik `.exe` na Windows, macOS i Linux | Technicznie niemożliwe — każdy system ma inny format binarium i inne zależności systemowe. |
| Electron zamiast Tauri | Większy instalator i zużycie pamięci; brak naturalnego mostu do rdzenia w Rust. |
| Moduł nadawcy w przeglądarce (stary ADR-0070) | RTF > 1 i setki MB modeli na telefonie; ADR-0105 wycofał to podejście. |
| Tylko relay przez serwer | Nie spełnia wymagania „aplikacja działa bez serwera” i nie daje adresu generowanego przez aplikację. |
| Tylko tunel Cloudflare | Losowy adres i brak SLA; msza nie może zależeć wyłącznie od darmowego tunelu. |
| Hot-swap dystrybucji w trakcie transmisji | Wymiana sinka w środku wypowiedzi gubi dźwięk i stan kolejki; stop/start jest przewidywalny. |
| WebRTC zamiast HTTP | Zysk opóźnienia nie jest wart sygnalizacji i SFU przy potoku 3–4 s (ADR-0105). |
| Auto-update w MVP | Bez podpisywania aktualizacje byłyby niebezpieczne; instalator z Releases wystarcza. |

## Powiązane

- Issues: [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583) (część E — aplikacja nadawcy); podzadania: [#607](https://github.com/pasjonatprogramowania/ordynariat-app/issues/607)–[#618](https://github.com/pasjonatprogramowania/ordynariat-app/issues/618) (m.in. podpisywanie instalatorów i auto-update [#618](https://github.com/pasjonatprogramowania/ordynariat-app/issues/618), odtwarzanie w tle Cordovy [#617](https://github.com/pasjonatprogramowania/ordynariat-app/issues/617))
- Dokumentacja: [`apps/broadcaster-desktop/README.md`](../../apps/broadcaster-desktop/README.md), [`apps/broadcaster/README.md`](../../apps/broadcaster/README.md), [`docs/benchmarks/live-mass-broadcast.md`](../benchmarks/live-mass-broadcast.md)
- Workflow: `.github/workflows/broadcaster-desktop-release.yml`