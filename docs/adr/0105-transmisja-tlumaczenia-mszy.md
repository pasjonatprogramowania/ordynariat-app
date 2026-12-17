# ADR-0105: Transmisja tłumaczenia mszy (jeden nadawca → wielu słuchaczy) i usunięcie tłumacza dokumentów oraz asystenta AI

- **Status:** Proponowany
- **Data:** 2026-12-17
- **Decydenci:** agent (issue #583, części A–B), do akceptacji właściciela w PR
- **Dotyczy:** [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583), benchmark [`docs/benchmarks/live-mass-broadcast.md`](../benchmarks/live-mass-broadcast.md), `tests/eval/live-mass/`, `apps/web/src/views/LiveMassView.vue`, `apps/api/hooks/liveMass.pb.js`, `infra/icecast/`; zastępuje [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0061](0061-weryfikator-tlumaczen-maly-model.md), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md), [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md), [ADR-0078](0078-wybor-silnika-llm-w-przegladarce.md), [ADR-0081](0081-historia-rozmow-asystenta.md), [ADR-0083](0083-wieksze-modele-onnx-i-macierz-wsparcia.md), [ADR-0091](0091-maly-qwen-tylko-webgpu-f16.md), [ADR-0096](0096-asystent-pogoda-trasa-geokodowanie.md), [ADR-0099](0099-tryb-rozmowy-stt-w-chmurze.md); zmienia [ADR-0093](0093-flagi-funkcji-per-grupa.md) i [ADR-0095](0095-egzekwowanie-flag-funkcji-grupy-w-api.md) (lista funkcji)

## Kontekst

Dziś każdy pielgrzym tłumaczy mszę sam, na swoim telefonie (ADR-0070, ADR-0083): Whisper i
m2m100 w przeglądarce, setki MB modeli na telefon, RTF > 1 na słabszych telefonach i pomijane
fragmenty. Do tego aplikacja ma tłumacza dokumentów (ADR-0059, ADR-0061) i asystenta AI
(ADR-0064, 0066, 0077, 0078, 0081, 0091, 0096). Właściciel zdecydował w #583:

1. msza ma działać w modelu **jeden nadawca → wielu słuchaczy**: organizator przechwytuje dźwięk
   (mikrofon urządzenia albo wejście USB / USB-C / jack ze wzmacniacza), potok STT → tłumaczenie →
   TTS działa u niego, a pielgrzym tylko **słucha strumienia audio**;
2. w danym momencie jest **najwyżej jedna transmisja**, wspólna dla wszystkich grup;
3. dwa tryby nadawcy: **lokalny** (modele na komputerze nadawcy) i **online** (providerzy w chmurze);
4. aplikacja nadawcy ma działać **tak samo na Windows, Linux i macOS**, z tym samym sposobem
   wczytywania modeli (komentarz właściciela w #583);
5. endpoint dystrybucji ma być wymienny;
6. tłumacz dokumentów (`/tlumacz`) i asystent AI (`/asystent`) znikają z aplikacji.

Benchmark z części A ([raport](../benchmarks/live-mass-broadcast.md)) zmierzył na laptopie z RTX
3070 Ti Laptop (8 GB VRAM) i 16 wątkami CPU: główny zestaw lokalny z issue, wariant CPU i
providerów Cloudflare Workers AI dostępnych z istniejącym tokenem. Kluczy Soniox, Inworld i
OpenRouter repo nie ma — te pomiary czekają na klucz (skrypt jest gotowy).

## Decyzja

Przyjmujemy **osobną aplikację nadawcy na komputer (Windows / Linux / macOS)**, **strumień HTTP
audio w stylu Icecast** jako wymienny kanał dystrybucji i **odbiornik audio w `/msza`** aplikacji
pielgrzyma; usuwamy tłumacza dokumentów, asystenta AI i wszystkie modele w przeglądarce.

### 1. Aplikacja nadawcy (część E)

- Katalog `apps/broadcaster/` (nowa aplikacja w monorepo, poza workspaces npm). Rdzeń w **Rust**
  (UI: Tauri 2, jedna lista ekranów: źródło → języki/tryb → podgląd → start/stop).
- Potok z trzema wymiennymi interfejsami `Stt`, `Translator`, `Tts`, każdy z implementacją
  lokalną i chmurową; przechwytywanie `cpal` (WASAPI / CoreAudio / ALSA) z listą urządzeń
  wejściowych, wskaźnikiem poziomu i testem 10 s; VAD/chunking: algorytm z dotychczasowego
  `packages/shared/src/liveTranslation.ts` (stan z `2743d87`) przepisany 1:1 z tymi samymi
  przypadkami testowymi; kolejka z backpressure jak w ADR-0070 pkt 4 (jawne pomijanie
  najstarszego fragmentu i licznik w UI).
- **Tryb lokalny = gotowe serwery natywne jako procesy pomocnicze (sidecar), z modelami z dysku**,
  dokładnie tak jak w benchmarku: CrispASR (`--server`), `llama-server` (llama.cpp) i `tts-server`
  (codec.cpp). Wszystkie trzy mają oficjalne buildy na Windows i Linux (Vulkan, CPU) oraz macOS
  (Metal), więc ten sam potok i te same pliki GGUF działają na trzech systemach bez własnych
  wiązań FFI. Nadawca pobiera pliki modeli z Hugging Face do katalogu danych aplikacji
  (sumy SHA-256 w manifeście aplikacji), offload GPU ustawia parametr (`-ngl`, `--gpu`).
- **Zestaw lokalny (rekomendacja z benchmarku):** STT `nvidia/nemotron-3.5-asr-streaming-0.6b`
  (GGUF Q8_0 z `cstr/nemotron-3.5-asr-streaming-0.6b-GGUF`, preset paczek 1120 ms) →
  MT `tencent/Hy-MT2-1.8B-GGUF` Q8_0 z glosariuszem liturgicznym w prompcie „Terminology” →
  TTS `BricksDisplay/Chatterbox-Multilingual-TTS-GGUF` Q8_0 (model + codec). Wymaga GPU
  (Vulkan/Metal, ok. 4,5 GB VRAM łącznie); na samym CPU potok jest kilkukrotnie wolniejszy
  od wymaganego (raport, tabela 2) — wtedy nadawca używa trybu online.
- **Zestaw online (rekomendacja warunkowa):** STT + MT **Soniox** (jedno połączenie), TTS
  **Inworld TTS-2** z polskim głosem; zapasowo tłumaczenie przez OpenRouter
  (`tencent/hy-mt2-7b`, ten sam model co lokalnie). Do czasu benchmarku z kluczami
  (raport, sekcja „Do uruchomienia z kluczem”) dopuszczalny jest **tryb mieszany**: STT
  `@cf/openai/whisper-large-v3-turbo` i MT `@cf/google/gemma-4-26b-a4b-it` (bez „myślenia”)
  z Workers AI + lokalny Chatterbox. Workers AI nie ma polskiego TTS w modelach natywnych,
  a Inworld przez Workers AI wymaga płatnych kredytów „unified billing”.
- Klucze providerów są **tylko w aplikacji nadawcy** (magazyn sekretów systemu: Windows
  Credential Manager / Keychain / Secret Service). Nie trafiają do aplikacji pielgrzyma ani do API.
- Opóźnienie docelowe: ≤ 5 s od końca wypowiedzi do początku audio tłumaczenia u nadawcy w trybie
  lokalnym GPU (zmierzone p50 ok. 3,3–3,8 s na nagraniach mszy) plus bufor dystrybucji.

### 2. Dystrybucja strumienia (część D)

- Usługa **Icecast 2.4** w `infra/docker/docker-compose.yml`, za Caddy pod `/live/`. Jeden punkt
  montowania `/live/msza.mp3` (MP3 mono 64 kb/s — odtwarzany przez `<audio>` na Android, iOS i
  desktop). Icecast odrzuca drugie źródło na zajętym punkcie montowania → **limit jednej
  transmisji** bez własnego kodu. `<max-listeners>` w konfiguracji.
- **Nadawca:** tylko `admin` i superadmin. Panel/API wydaje **token nadawcy** (HMAC-SHA256,
  ważny 12 h): `POST /api/ordynariat/live-mass/broadcaster-token`. Aplikacja nadawcy łączy się
  z Icecast metodą `PUT` z hasłem = token. Icecast sprawdza je wywołaniem `stream_auth` do
  `POST /api/ordynariat/live-mass/icecast/source-auth` (PocketBase, sieć wewnętrzna Dockera).
- **Słuchacz:** zalogowany użytkownik aplikacji (dowolna rola), którego grupa nie ma wyłączonej
  funkcji `msza`. `POST /api/ordynariat/live-mass/ticket` wydaje bilet (HMAC, 5 min na
  połączenie); odtwarzacz łączy się z `/live/msza.mp3?ticket=…`, a Icecast sprawdza bilet przez
  `listener_add` → `POST /api/ordynariat/live-mass/icecast/listener-auth`.
- **Status:** `GET /api/ordynariat/live-mass/status` → `{ live: boolean }` (PocketBase czyta
  `status-json.xsl` Icecasta z sieci wewnętrznej). Odbiornik odpytuje go co 10 s.
- Sekret HMAC `LIVE_MASS_SECRET` i hasło admina Icecasta tylko w zmiennych środowiska serwera.
- **Wymienność:** aplikacja nadawcy pisze do interfejsu `Sink` (dziś `IcecastSink`, HTTP PUT),
  odbiornik dostaje adres strumienia z API. Zmiana na LL-HLS albo WebRTC SFU = nowa implementacja
  `Sink` + inny adres, bez zmian w potoku.
- **Bez nagrywania** — Icecast nie ma `dump-file`; transmisja istnieje tylko na żywo.

### 3. Odbiornik w aplikacji pielgrzyma (część F)

`/msza` to odtwarzacz: stan „Na żywo” / „Brak transmisji”, jeden duży przycisk Słuchaj /
Zatrzymaj (≥ 44 px), głośność, automatyczne ponowne łączenie z komunikatem przy słabym
zasięgu, Media Session API (odtwarzanie przy wygaszonym ekranie). Telefon nie pobiera
żadnych modeli. Flaga `msza` (ADR-0093) nadal wyłącza funkcję grupie.

### 4. Usunięcie tłumacza dokumentów, asystenta i modeli w przeglądarce (część C)

- Trasy `/tlumacz` i `/asystent` znikają (wejście → „Nie znaleziono”), razem z widokami,
  `features/translator`, `features/assistant`, kodem modeli w `packages/shared`
  (`translator`, `translatorVerifier`, `assistant*`, `localModels*`, `modelMirror`, `ocrQuality`,
  `liveTranslation`), hookiem `assistantSearch.pb.js` i zależnościami `vue-llm`,
  `@huggingface/transformers`, `onnxruntime-web`, `@llamaindex/liteparse-wasm`, `@orama/orama`.
- `APP_FEATURE_IDS` = `msza`, `chat`, `nagrania`, `dysk`, `dokumenty`; migracja
  `1751010600_remove_ai_feature_flags.js` czyści `asystent` i `tlumacz` z `groups.disabled_features`
  (`down` przywraca listę wartości pola).
- Aplikacja przy starcie usuwa z urządzenia dane usuniętych funkcji (klucz OpenRouter, historia
  asystenta w IndexedDB, cache modeli) — `apps/web/src/app/legacyAiCleanup.ts`.
- **Poza tym ADR** (osobne zadanie, wymaga decyzji właściciela, bo kasuje dane i infrastrukturę):
  serwerowe proxy Cloudflare Workers AI (`cloudflareAi.pb.js`, kolekcja `ai_provider_settings`,
  ADR-0080), lustro modeli `/models` i R2 (ADR-0082, ADR-0098), pobieranie w tle (ADR-0073).
  Po tej zmianie żadna funkcja pielgrzyma z nich nie korzysta; trasy AI nie są już przypisane
  do flag funkcji (ADR-0095).

### 5. Założenia do potwierdzenia przez właściciela (pytania z #583)

1. Języki źródłowe: francuski, włoski, hiszpański, portugalski, niemiecki, angielski — wszystkie
   obsługuje Nemotron 3.5 ASR i Hy-MT2.
2. Słuchać mogą zalogowani użytkownicy aplikacji (nie publicznie) — mniejsze ryzyko nadużycia
   łącza i jasny zakres przetwarzania.
3. Tryb lokalny dotyczy modeli nadawcy; dystrybucja nadal przez internet (Icecast na serwerze).
   Odbiór w sieci lokalnej nadawcy (hotspot) — osobna decyzja po pilotażu.
4. Transmisja nie jest nagrywana.

## Konsekwencje

### Pozytywne

- Pielgrzym nie pobiera modeli i nie obciąża telefonu; słucha zwykłego strumienia audio.
- Jakość nie zależy od telefonu: STT 0,6B + MT 1,8B + TTS na GPU nadawcy, glosariusz liturgiczny
  w jednym miejscu.
- Ten sam potok i te same pliki modeli na Windows, Linux i macOS (gotowe serwery natywne).
- Initial JS aplikacji pielgrzyma nie rośnie; znika ok. 50 plików asystenta i kod modeli.
- Limit jednej transmisji i uwierzytelnienie bez własnego serwera strumieniowego (Icecast + hooki).

### Negatywne / koszty

- Nowy projekt (`apps/broadcaster/`, Rust + Tauri) z buildem na trzy systemy, podpisywaniem i
  aktualizacjami; dystrybucja do 1–2 organizatorów.
- Nowa usługa w Dockerze (Icecast) i ruch wychodzący z serwera: 64 kb/s × liczba słuchaczy
  (100 słuchaczy ≈ 6,4 Mb/s, ok. 2,9 GB na godzinę).
- Opóźnienie: potok lokalny ok. 3–4 s (p50) + bufor odtwarzacza HTTP (zwykle 1–3 s).
- Tryb lokalny wymaga laptopa z GPU (≈ 4,5 GB VRAM); bez GPU — tylko online.
- Pielgrzymi tracą tłumacza dokumentów i asystenta (decyzja właściciela).

### Neutralne

- Kod nadawcy w Rust jest poza `npm run lint/test`; ma własne `cargo test` w CI (do dodania
  razem z częścią E).
- AGENTS.md § 7 (wiersz `vue-llm`) i § 8.1 (wyjątek `v-html` ADR-0066) wymagają aktualizacji
  przez właściciela — biblioteki już nie ma.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Moduł nadawcy w panelu admina (przeglądarka, WebGPU) | Brak llama.cpp/CrispASR, limity pamięci karty, usypianie kart przy 1–2 h pracy; ADR-0070 pokazał RTF > 1 dla Whisper base w przeglądarce. Dopuszczalny tylko jako MVP trybu online z proxy kluczy w API — benchmark lokalny wypadł dobrze, więc nie jest potrzebny. |
| Aplikacja nadawcy z modelami przez własne wiązania FFI (whisper-rs, llama-cpp-rs, ort) | Trzy różne wiązania i buildy na trzy systemy; codec.cpp i CrispASR nie mają stabilnych wiązań Rust. Sidecar z gotowymi serwerami daje ten sam efekt przy mniejszym kodzie. |
| Python (NeMo / Transformers) u nadawcy | Instalacja PyTorch/CUDA na laptopie organizatora, brak jednego binarnego pakietu na trzy systemy. |
| WebRTC SFU (Cloudflare Realtime, LiveKit) | Opóźnienie < 1 s nie zmienia odbioru przy potoku 3–4 s; więcej elementów i kosztów. Możliwe później jako inna implementacja `Sink`. |
| LL-HLS przez CDN | Segmenty plus playlisty to więcej infrastruktury niż Icecast; zysk (CDN) ważny dopiero przy tysiącach słuchaczy. |
| Publiczny strumień bez biletu | Prościej, ale każdy z adresem może odtwarzać i obciążać łącze serwera. |
| Zostawić tłumacza i asystenta | Decyzja właściciela w #583. |

## Powiązane

- Issues: #583 (części A–F), #565 (tryb rozmowy w tłumaczu — staje się zbędny), #582 F4 (`today_plan` asystenta — odpada)
- Benchmark: [`docs/benchmarks/live-mass-broadcast.md`](../benchmarks/live-mass-broadcast.md), skrypty `tests/eval/live-mass/`
- Poprzedni benchmark mszy w przeglądarce: [`docs/benchmarks/live-mass-translation.md`](../benchmarks/live-mass-translation.md)
