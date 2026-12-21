# ADR-0116: Lokalne silniki STT/MT/TTS nadawcy (sidecary, modele i weryfikacja GPU)

- **Status:** Proponowany
- **Data:** 2026-12-21
- **Zweryfikowano z kodem:** 2026-12-21
- **Decydenci:** właściciel produktu, zespół nadawcy
- **Dotyczy:** [#665](https://github.com/pasjonatprogramowania/ordynariat-app/issues/665), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0106](0106-zrodlo-modeli-nadawcy.md), [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), [ADR-0110](0110-providerzy-google-cloud-i-gemini-api.md), `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/models.rs`

## Kontekst

Tryb `MachineLocal` nadawcy ma działać bez internetu: STT → MT → TTS na komputerze
nadawcy. Dziś (stan przed tym ADR-em):

- `MODELS` (ADR-0106) opisuje cztery pliki GGUF (3,45 GB) dla CrispASR, `llama-server` i
  `tts-server`, ale instalator pakuje tylko `cloudflared` i `ffmpeg` — do modeli nie ma
  programu, który by je uruchomił.
- `SidecarProcess::spawn()` i `require_gpu()` istnieją w `local_adapters.rs`, ale żaden
  kod aplikacji ich nie wywołuje; brakuje też funkcji uruchamiającej cały zestaw silników.
- Kontrakty HTTP są zmyślone: STT `POST /transcribe?lang=...` z surowym `audio/wav` i TTS
  `POST /synthesize` z JSON-em `{text, lang}` nie odpowiadają żadnemu serwerowi, który
  umie wczytać wskazane modele. Tylko `LlamaServerTranslator` (`/v1/chat/completions`)
  pasuje do prawdziwego `llama-server`.
- Modele STT (nemotron) i TTS (Chatterbox) to pliki GGUF dla konkretnych implementacji;
  nemotron nie ma publicznego serwera, a Chatterbox jest obsługiwany przez
  `codec.cpp`/`tts-server`.

Bez decyzji „jaki serwer, jaki model, skąd binarka” kod lokalnego potoku nie może
powstać, a pobrane 3,45 GB modeli pozostaje bezużyteczne.

## Decyzja

Przyjmujemy, że tryb `MachineLocal` uruchamia trzy natywne serwery jako procesy
potomne (`SidecarProcess`), każdy na `127.0.0.1` z losowym wolnym portem, a gotowość
jest sprawdzana przez `GET /health` z limitem czasu:

| Rola | Serwer (wersja) | Licencja | Kontrakt HTTP | Model |
| --- | --- | --- | --- | --- |
| STT | `whisper-server` z whisper.cpp, tag `b5907` | MIT | `POST /inference` (multipart: `file` = WAV PCM16 16 kHz mono, `language`, `response_format=json`) → `{"text": "..."}`; `GET /health` → `{"status":"ok"}` (503 podczas ładowania) | `ggml-small.bin` (wielojęzyczny, 487 601 967 B, SHA-256 `1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b`, MIT) z `ggerganov/whisper.cpp` |
| MT | `llama-server` z llama.cpp, tag `b13581` | MIT | `POST /v1/chat/completions` (bez zmian); `GET /health` | `Hy-MT2-1.8B-Q8_0.gguf` (Apache-2.0), bez zmian |
| TTS | `tts-server` z codec.cpp, tag `v0.1.0` | MIT | `POST /v1/audio/speech` JSON `{model, input, response_format:"wav"}` → WAV mono 24 kHz; `GET /health` | `chatterbox-mtl-q8_0.gguf` + `codec-q8_0.gguf` (MIT), bez zmian |

Szczegóły decyzji:

1. **Modele STT.** Nemotron zastępujemy modelem whisper.cpp `ggml-small.bin` (wielojęzyczny,
   z polskim). Nemotron nie ma publicznego serwera zgodnego z kontraktem, a whisper-server
   jest jednym z najbardziej dojrzałych lokalnych serwerów STT. Zmiana dotyczy wpisu `asr`
   w `MODELS` i lustra modeli; ADR-0106 pozostaje źródłem mechanizmu pobierania.
2. **MT bez zmian.** `Hy-MT2-1.8B` to zwykły GGUF obsługiwany przez `llama-server`;
   dotychczasowy kontrakt `/v1/chat/completions` jest prawdziwy i zostaje. Zmienia się
   prompt: karta modelu nie przewiduje promptu systemowego i wymaga angielskiego polecenia
   z pełną nazwą języka (z polskim poleceniem i kodem `en` model oddawał polski tekst).
   Serwer startuje z `--ctx-size 4096 --parallel 1`; bez tego rezerwuje ok. 6 GB VRAM i na
   karcie 8 GB nie zostaje miejsca dla TTS.
3. **TTS przez `codec.cpp`.** Modele Chatterbox to para backbone + codec, a `tts-server`
   z codec.cpp je ładuje i wystawia OpenAI-zgodne `POST /v1/audio/speech`. Zwracany dźwięk
   ma 24 kHz, więc adapter resampluje go do 16 kHz przez `capture::Resampler` (potok
   oczekuje 16 kHz). Tekst dostaje prefiks języka `[pl]`, małe litery i
   normalizację NFKD zgodnie z kartą modelu (tokenizer nie zna złożonych liter z
   diakrytykami). NFKD robi crate `unicode-normalization` (MIT/Apache-2.0).
   Serwer strumieniuje WAV z długością `0xFFFFFFFF`, więc `wav.rs` czyta wtedy dane do
   końca odpowiedzi.
4. **Dostarczanie binarek.** Silniki nie są pakowane do instalatora. Są pobierane przy
   pierwszym użyciu z oficjalnych wydań GitHub, weryfikowane po SHA-256 i rozpakowywane
   systemowym `tar` (na Windows `tar.exe`/bsdtar obsługuje ZIP, na Unix GNU tar sam
   wykrywa gzip). Powód: instalator nie puchnie o ~150 MB, nie trzeba utrzymywać wielu
   wariantów CUDA/Vulkan/Metal, a archiwa zawierają komplet bibliotek DLL/DYLIB, których
   obecny skrypt sidecarów i tak by nie skopiował. Warianty: MT i TTS na Windows/Linux
   z Vulkanem (NVIDIA/AMD/Intel), na macOS arm64 z Metalem; STT korzysta z oficjalnego
   builda whisper.cpp (Windows/Linux x64), bo wydanie `b5907` nie publikuje binarki
   `whisper-server` dla macOS ani wariantu Vulkan. STT na macOS kończy się czytelnym
   błędem do czasu publikacji własnej kompilacji w lustrze.
5. **Weryfikacja GPU przed startem.** `require_gpu()` jest wołane przed uruchomieniem
   silników trybu `MachineLocal` (`detect_gpu_status()`: `nvidia-smi` na Windows/Linux,
   Apple Silicon/Metal na macOS). Brak GPU → polski komunikat w GUI i żaden proces nie
   startuje. Samo wykrycie obecności karty nie wybiera backendu — wybiera go wariant
   binarki z manifestu.
6. **Cykl życia.** Start jest „wszystko albo nic”: najpierw porty, potem kolejno STT, MT,
   TTS; błąd któregokolwiek zatrzymuje już uruchomione procesy. `stop()` i `Drop`
   robią `kill` + `wait`, więc nie zostają sieroty. Uchwyt `LocalEngines` trzyma
   kontroler transmisji i zwalnia go w `stop()` oraz przy zamykaniu okna. Zatrzymanie w
   trakcie startu ustawia flagę anulowania (pobieranie, czekanie na `/health`, kolejne
   silniki), a zamknięcie okna czeka do 5 s, aż start posprząta. Zabicie samej aplikacji
   (awaria, Menedżer zadań) może zostawić silniki działające.

7. **STT liczy na CPU.** Przypięty build `whisper-server` nie ma backendu GPU (wariant CUDA
   to osobne archiwum 735 MB i tylko NVIDIA). Uruchamiamy go z maks. 8 wątkami; MT i TTS
   działają na GPU przez Vulkan.

### Pomiar na żywo (2026-12-22, Windows 11, RTX 3070 Ti Laptop 8 GB)

Syntetyczna wypowiedź 8 s po polsku, silniki i modele pobrane przez aplikację, kod
`LocalEngines` + adaptery:

| Etap | Czas |
| --- | --- |
| Start trzech silników | 10–17 s |
| STT (CPU, 8 wątków) | 3,1–3,3 s |
| MT (pierwsze / kolejne wywołanie) | 1,0 s / 0,4 s |
| TTS (6 s mowy) | 1,7–2,0 s |

Zajęte ok. 4,9 GB VRAM. Tłumaczenie na angielski i niemiecki poprawne, po `stop()` nie
zostały procesy silników.

## Konsekwencje

### Pozytywne

- Każdy adapter rozmawia z realnym serwerem, który umie wczytać wskazany model; koniec
  fikcyjnych endpointów.
- Jeden mechanizm pobierania (modele i silniki), z SHA-256 i wznowieniem; nieudane
  pobranie nigdy nie daje uruchamialnego pliku.
- Instalator nie rośnie o binarki silników, a użytkownik z inną kartą może dostać
  właściwy wariant (Vulkan/Metal/CUDA) bez przebudowy aplikacji.
- Brak GPU jest widoczny przed startem, a nie jako tajemniczy błąd procesu.

### Negatywne / koszty

- Pierwszy start trybu lokalnego wymaga pobrania modeli i silników (razem ok. 3,25 GB +
  ok. 80 MB archiwów) i rozpakowania na dysku.
- macOS bez whisper-server: STT tam nie działa do czasu opublikowania kompilacji;
  aplikacja musi to jasno komunikować.
- whisper-server jest serwerem wsadowym (nie streamuje); opóźnienie zależy od długości
  wypowiedzi i mocy GPU/CPU.
- Wersje silników są przypięte do tagów; aktualizacja to zmiana tego ADR-a (lub nowego)
  i wpisów w `models.rs`.

### Neutralne

- Model MT i para TTS pozostają te same co w ADR-0106; zmienia się tylko `asr`.
- Serwery słuchają wyłącznie `127.0.0.1`; nie są dostępne z sieci.

## RODO i dane

Wszystkie silniki działają lokalnie na komputerze nadawcy: audio mszy, tekst i tłumaczenie
nie opuszczają urządzenia. Pobierane są wyłącznie pliki modeli i binarek (bez danych
osobowych). Logi silników nie zawierają audio; adaptery nie logują tekstu wypowiedzi ani
sekretów. Osoby, których głos jest przetwarzany, są informowane przez organizatora jak
przy dotychczasowym trybie lokalnym (ADR-0010, ADR-0105).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić CrispASR + `tts-server` z fikcyjnymi kontraktami | Nie istnieje publiczny serwer, który uruchomi wskazane GGUF-y; kontrakty nie odpowiadają rzeczywistości. |
| STT: nadal nemotron, ale z własnym serwerem | Nemotron nie ma publicznego serwera; pisanie własnego wrappera to setki linii i utrzymanie modelu. |
| TTS: Piper z głosami pl_PL | Piper jest CLI, nie serwerem HTTP; phonemizacja przez espeak-ng (GPL-3.0) komplikuje dystrybucję instalatora, a jakość polskiego głosu wymaga osobnego benchmarku. |
| TTS: Kokoro / OuteTTS | Kokoro wymaga Pythona/FastAPI; OuteTTS nie ma dojrzałego serwera z kontraktem HTTP. Chatterbox ma gotowy `tts-server` (MIT) i już jest w `MODELS`. |
| Pakować silniki do instalatora (externalBin) | Archiwa zawierają wiele DLL/DYLIB, których skrypt sidecarów nie kopiuje; rosną rozmiar i liczba wariantów GPU. |
| Budować silniki ze źródeł w CI | Wymaga zmian workflow (poza zakresem #665), a kompilacja CUDA/Vulkan/Metal na trzy systemy to długie, kruche buildy. |
| Python `faster-whisper`/`Kokoro-FastAPI` jako sidecar | Dodaje interpreter i środowisko Pythona do instalatora; więcej ruchomych części niż natywny serwer. |
| TTS w chmurze (Inworld/Gemini) | To tryb `MachineOnline` (ADR-0110); `MachineLocal` ma działać bez internetu. |

## Sprzęt i GPU

- Windows/Linux: karta NVIDIA ze sterownikiem i Vulkanem. Binarki Vulkan działają też na
  AMD/Intel, ale `detect_gpu_status()` rozpoznaje dziś tylko `nvidia-smi`, więc te karty są
  blokowane.
- macOS: Apple Silicon (Metal).
- Minimum: GPU z co najmniej 8 GB pamięci (MT 1,8B Q8_0 + TTS Q8_0 + STT small
  mieszczą się z zapasem), 16 GB RAM, ok. 8 GB wolnego dysku na modele i silniki.
- `require_gpu()` sprawdza tylko obecność karty; wydajność i wybór backendu zależą od
  wariantu binarki. Brak karty = twarda blokada startu z czytelnym powodem.

## Powiązane

- Issues: [#665](https://github.com/pasjonatprogramowania/ordynariat-app/issues/665), #612, #583
- Dokumentacja: `apps/broadcaster/README.md`, `apps/broadcaster-desktop/README.md`
