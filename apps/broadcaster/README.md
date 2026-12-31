# Nadawca transmisji tłumaczenia mszy

Aplikacja organizatora na Windows, Linux i macOS ([ADR-0105](../../docs/adr/0105-transmisja-tlumaczenia-mszy.md), issue #583, część E). Przechwytuje dźwięk mszy, tnie go na wypowiedzi, tłumaczy (STT → tłumaczenie → TTS) i wysyła strumień do Icecasta. Pielgrzymi słuchają w `/msza` aplikacji.

## Stan

Jest rdzeń w Rust (zależności w `Cargo.toml`), z testami:

| Moduł                  | Co robi                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chunking.rs`          | VAD i cięcie na wypowiedzi — algorytm 1:1 z dawnego `liveTranslation.ts` (te same testy)                                                                 |
| `models.rs`            | pobieranie modeli i binarek silników z lustra / wydań GitHub (ADR-0106, ADR-0116): SHA-256, Range, anulowanie                                            |
| `pipeline.rs`          | interfejsy `Stt`, `Translator`, `Tts`, tryb lokalny / online, przełączanie bez restartu; flaga pauzy tłumaczenia (pieśń/cisza)                           |
| `live.rs`              | silnik transmisji na żywo: wątek przechwytywania źródła PCM, kolejka drop-oldest do wątku wyjścia, cisza keep-alive, migawka stanu, pauza z epoką i stop |
| `transcript_filter.rs` | filtr transkryptu przed MT: znaczniki muzyki/ciszy, powtórzenia jednego słowa, halucynacje Whispera (#670)                                               |
| `google_adapters.rs`   | silniki Google Cloud (STT/TTS) i Gemini API (STT/MT/TTS); klucz tylko w nagłówku HTTP (ADR-0110)                                                         |
| `queue.rs`             | kolejka z backpressure: przy zatorze pomija najstarszą wypowiedź i liczy pominięcia                                                                      |
| `session.rs`           | najwyżej jedna transmisja w aplikacji                                                                                                                    |
| `sink.rs`              | interfejs `Sink`, tryb `StreamMode` (`Ice-Genre`) i klient źródła Icecasta (`PUT` po TLS do hosta ingest, token nadawcy z API jako hasło; ADR-0115)      |
| `voice.rs`             | tryb głosu żywego tłumacza: porcje 200 ms, filtr górnoprzepustowy, bramka szumu, normalizacja, pauza i poziom                                            |
| `wav.rs`               | odczyt i zapis WAV PCM16 mono                                                                                                                            |
| `tunnel.rs`            | serwer MP3 na `127.0.0.1`: token w ścieżce, limit słuchaczy, długi `stream.mp3` (`HEAD`/`chunked`/CORS) i krótkie porcje `live.m3u8` (ADR-0144)          |
| `hls.rs`               | porcje HLS po ok. 2 s dla trybu Tunel: ramki MP3 w MPEG-TS; tunel oddaje je od razu, a długi strumień po 12–15 s (ADR-0144)                              |
| `mp3_sidecar.rs`       | długowieczny enkoder MP3 (`ffmpeg`/`lame`) na czas sesji + token sesji tunelu z CSPRNG                                                                   |
| `pacer.rs`             | pacing trybu maszynowego: TTS w tempie 1× real-time i cisza keep-alive w przerwach                                                                       |
| `cloudflared.rs`       | uruchomienie quick tunnel `cloudflared`, odczyt adresu HTTPS, timeout i zatrzymanie procesu potomnego                                                    |

`capture.rs` resample’uje dźwięk do 16 kHz, a w trybie głosu tłumacza do 24 kHz, bo tyle dostaje słuchacz ([ADR-0131](../../docs/adr/0131-dzwiek-24-khz-do-sluchacza.md)); przy decymacji (48 / 44,1 kHz) przed interpolacją działa kaskada biquadów Butterwortha 4. rzędu z odcięciem 0,45 × częstotliwość docelowa, więc wysokie składowe nie aliasują się do pasma mowy (#670).

## Transport źródła (ADR-0115)

Nadawca łączy się z `https://<host ingest>` (TLS przez `native-tls`) i wysyła strumieniowy
`PUT` z `Content-Length` — bez `Expect: 100-continue` i bez `Transfer-Encoding: chunked`
(Icecast 2.4.4 nie dekoduje chunked dla źródła). `http://` jest dozwolony tylko dla
localhost (testy i dev). Nieudane pierwsze
połączenie od razu zwraca błąd z czytelnym komunikatem (`SinkError::user_message`); kolejne
próby dzieli odstęp 4 s, 8 s, 16 s… maks. 30 s (kasowany udanym połączeniem), więc porcja
audio co 100–200 ms nie powtarza TLS i `PUT`. Po zerwaniu trwającej transmisji ponawiamy z
backoffem 1 s, 2 s, 4 s… maks. 30 s, także przy `403` i `5xx`; tylko `401` kończy od razu.

## Silniki Google (ADR-0110)

Tryb online może używać Google Cloud Speech-to-Text / Text-to-Speech albo Gemini API (STT, tłumaczenie i TTS jednym kluczem). Klucze idą wyłącznie w nagłówkach (`X-Goog-Api-Key` dla Cloud, `x-goog-api-key` dla Gemini), nigdy w URL ani logach; `Debug` konfiguracji pokazuje `[REDACTED]`.

- `GOOGLE_CLOUD_API_KEY` — klucz ograniczony w GCP do Speech-to-Text i Text-to-Speech.
- `GOOGLE_CLOUD_SPEECH_URL` / `GOOGLE_CLOUD_TTS_URL` — adresy bazowe API (testy używają lokalnej atrapy).
- `GOOGLE_CLOUD_TTS_VOICE` — głos TTS, domyślnie `pl-PL-Wavenet-A`.
- `GEMINI_API_KEY` — klucz Gemini API (STT, MT, TTS).
- `GEMINI_API_URL` — adres bazowy, domyślnie `https://generativelanguage.googleapis.com`.
- `GEMINI_STT_MODEL` / `GEMINI_MT_MODEL` / `GEMINI_SPEECH_MODEL` / `GEMINI_TTS_MODEL` — modele (ADR-0122), domyślnie `gemini-transcribe-1` / `gemini-3.5-flash-lite` / `gemini-3.5-flash-lite` / `gemini-3.8-flash-lite-tts`.
- TTS Gemini działa strumieniem (`streamGenerateContent`, ADR-0127): pierwszy dźwięk trafia do nadawania, zanim synteza zdania się skończy. Ponowienia są tylko przed pierwszym dźwiękiem; błąd w trakcie urywa zdanie, a potok przechodzi do następnego.
- `GEMINI_TTS_VOICE` — głos TTS, domyślnie `Kore`; `GEMINI_GLOSSARY` — opcjonalny glosariusz tłumaczenia.

Po wyczerpaniu darmowych pul (60 min STT i 1–4 mln znaków TTS miesięcznie w Cloud, limitowany Free Tier Gemini) wymagane jest konto billingowe i DPA (ADR-0110).

## Silniki chmurowe (`online_adapters.rs`, #666)

Adaptery używają rzeczywistych kontraktów providerów, nie własnych proxy.
Żądania `https://` idą przez natywny TLS systemu (`native-tls`, certyfikaty
z magazynu systemu):

- **Soniox STT** — asynchroniczny REST: `POST /v1/files` (multipart, pole `file`),
  `POST /v1/transcriptions` (`file_id`, `model`, `language_hints`), polling
  `GET /v1/transcriptions/{id}` po `status`, `GET …/transcript`, sprzątanie
  `DELETE` transkrypcji i pliku; każda wypowiedź niesie to samo
  `client_reference_id` przy uploadzie i utworzeniu transkrypcji. Po niepewnej
  odpowiedzi (5xx, timeout, zerwane połączenie) tło zamiata osierocone kopie po
  tym odniesieniu w przebiegach o rosnących opóźnieniach (od razu, 5 s, 30 s,
  120 s); nieudane usunięcie znanego zasobu jest ponawiane w kolejnych
  przebiegach. Po ostatnim przebiegu (ok. 155 s od pierwszego) odniesienie jest
  porzucane; Soniox sam usuwa asynchroniczne pliki i transkrypcje po 30 dniach
  (https://docs.soniox.com/stt/async/limits-and-quotas.mdx). Zamknięcie adaptera
  czeka najwyżej 2 s: znane usunięcia, także te z późniejszym terminem, są
  ponawiane co 0,3 s, listowanie w toku ma limit 1 s przycięty do tego terminu,
  a odniesienie bez znanego zasobu wygasa. Domyślny model: `stt-async-v6`.
- **Inworld TTS** — `POST /tts/v1/voice`, `Authorization: Basic <klucz>` (klucz
  z panelu jest już base64, przekazywany bez zmian), odpowiedź JSON z
  `audioContent` (base64, WAV `LINEAR16` 24 kHz).
- **Workers AI MT** — oficjalne REST Cloudflare
  (`/client/v4/accounts/{account_id}/ai/run/@cf/meta/m2m100-1.2b`), bez
  pośrednictwa naszego serwera.
- **OpenRouter** (ADR-0163) — `https://openrouter.ai/api/v1`, tylko dostawcy bez
  przechowywania danych. Każdy krok ma model zapasowy innej firmy:
  - STT: `POST /audio/transcriptions`, `cohere/transcribe-2`, zapas `microsoft/mai-transcribe-2.5`,
  - MT: `POST /chat/completions`, `openai/gpt-6.1-terra`, zapas `deepseek/deepseek-v4.1-flash-1214`,
  - TTS: `POST /audio/speech`, `microsoft/mai-voice-2.1-flash`, zapas `google/gemini-3.8-flash-lite-tts`.

Klucze idą wyłącznie w nagłówkach `Authorization`, nigdy w URL ani logach;
`Debug` konfiguracji pokazuje `[REDACTED]`.

## Strumieniowe rozpoznawanie mowy (Gemini Live, ADR-0123, #671)

`gemini_live.rs` prowadzi jedną sesję WebSocket z modelem `gemini-transcribe-live-1` na osobnym wątku: `push` tylko kopiuje próbki do kolejki, a `poll` zwraca `Interim`, `Final`, `Connected` i `Unavailable`. Audio idzie w porcjach 100 ms (PCM16, 16 kHz) dopiero po `setupComplete`; gdy przez 5 s nic nie wysyłamy, co sekundę idzie 100 ms ciszy, żeby sesja nie wygasła. Co 2 s idzie Ping, a porcje czekają w kolejce ponowienia, aż Pong je potwierdzi; bez Ponga przez 5 s sesja jest zrywana i łączona od nowa, a niepotwierdzone audio wraca do kolejki (w granicach 30 s bufora, resztę liczy `dropped_ms`). Sesja przełączana jest po 9 minutach (limit z ADR-0123) albo po `goAway`: nowa łączy się, zanim stara zostanie zamknięta; stara dostaje `audioStreamEnd` i dokańcza tylko finały (drenaż kończy się na jej finale albo po 5 s), a tekst nowej czeka na nią. Backoff zeruje się, gdy sesja dowiedzie życia (pierwszy transkrypt albo 10 s życia), a zegar przerwy startuje od nowa tylko po utracie sesji, która żyła co najmniej `connect_timeout`: seria szybkich zerwań to jedna przerwa, więc serwer zamykający połączenie tuż po `setupComplete` nie przesuwa terminu `Unavailable`; bez dowodu przez 5 s zgłaszane jest `Unavailable` (raz na przerwę), a po zgłoszeniu ponowienia idą co 30 s; po powrocie pojawia się `Connected`. Błąd klucza (401/403 przy handshake z treścią inną niż limit, zamknięcie 1008 bez słów o limicie) jest trwały i nie jest ponawiany. Klucz idzie wyłącznie w nagłówku `x-goog-api-key`; `ws://` jest dopuszczony tylko dla 127.0.0.1, localhost i ::1 (testy), reszta wymaga `wss://`. Aplikacja nie ma loggera; przyszły logger musi wyłączyć target `tungstenite`, bo śledzi handshake razem z kluczem. Filtr `transcript_filter` nie jest tu stosowany: moduł zwraca surowe transkrypty. Testy (`tests/gemini_live.rs`) działają na lokalnym serwerze WebSocket na `127.0.0.1`, bez sieci.

## Tłumaczenie mowa na mowę (Gemini Live Translate, ADR-0124, #672)

`gemini_translate.rs` tłumaczy mowę na mowę modelem `gemini-4-live-translate` na osobnym wątku: `push` przekazuje próbki 16 kHz, a `poll` zwraca `Audio` (PCM 24 kHz), `InputText`, `OutputText`, `Connected`, `Unavailable`, `FormatError` i `Rejected`. Wejście idzie w porcjach 100 ms (PCM16, cisza też); gdy sesji nie ma, bufor trzyma najnowsze 30 s, a po powrocie usługi odtwarzane jest najwyżej 3 s najnowszej mowy (reszta i niepotwierdzone porcje trafiają do `dropped_input_ms`). Wyjście ma kolejkę 10 s: przy przepełnieniu wypada tylko najstarsze `Audio` (liczone w `dropped_output_ms`), nigdy zdarzenia stanu. Zły `mimeType` (brak `rate=24000`, inny typ albo częstotliwość, nieparzysta długość) daje najwyżej jeden `FormatError` na sesję do następnego dobrego audio, a nie `Unavailable`. Co 2 s idzie Ping z numerem, a Pong potwierdza porcje wysłane przed nim; bez Ponga przez 5 s sesja jest zrywana, a niepotwierdzone audio liczone jako utracone. Sesja odnawiana jest po 9 minutach albo po `goAway`: nowa łączy się pierwsza, stara dostaje `audioStreamEnd` i dokańcza audio (po `generationComplete`/`turnComplete` kończy po 500 ms ciszy, każde kolejne audio ją przedłuża, maksymalnie 5 s), a zdarzenia nowej czekają na nią. Język docelowy pochodzi z jawnej tabeli i idzie do `translationConfig.targetLanguageCode` (`en`, `de`, `uk`, `it`, `es`, `fr`, `pl`, `pt-BR`, `pt-PT`; warianty jak `en-US`, `es-419`, `pt` są mapowane na te kody); inny kod to czytelny błąd. Mowa, która już jest w języku docelowym, nie jest powtarzana (`echoTargetLanguage: false`): wtedy słychać ciszę. Po przerwie `Unavailable` pada raz, a `Connected` dopiero gdy nowa sesja dowiedzie życia (pierwszy komunikat modelu, Pong albo `proven_after`), a po udanym kluczu 1008 bez słów o kluczu jest zwykłym zerwaniem (przed pierwszym sukcesem 1008 o modelu to `Rejected` z komunikatem o odrzuconym żądaniu); słowa o kluczu są trwałe tylko przy zamknięciu 1007/1008. Klucz idzie wyłącznie w nagłówku `x-goog-api-key`; `ws://` jest dopuszczony tylko dla pętli zwrotnej w testach. Testy (`tests/gemini_translate/`) działają na lokalnym serwerze WebSocket na `127.0.0.1`, bez sieci; `stop()` nie czeka na wątek łączący: flagę zatrzymania sprawdza między adresami, a każdy adres ma własny termin TCP (DNS nie da się przerwać).

## Tłumaczenie mowa na mowę przez OpenRouter (ADR-0129, #672)

`openrouter_speech.rs` tłumaczy mowę na mowę modelem `openai/gpt-realtime-2.1-mini` przez OpenRouter. Wystarczy jeden klucz OpenRouter. Tryb kosztuje około 2 USD za godzinę mszy. Sesja jest odnawiana co 4 minuty, gdy żadna odpowiedź nie jest w toku. OpenRouter rezerwuje środki na każdą rozmowę, więc przed mszą zostaw na koncie i w limicie klucza co najmniej 2 USD ponad koszt transmisji.

## Modele (ADR-0106, ADR-0116, ADR-0130, ADR-0134, ADR-0142, ADR-0160, ADR-0162)

Tryb lokalny pobiera z kartą ok. 8,1 GB plików, a bez karty ok. 2 GB: filtr szumu `dpdfnet4.onnx`, modele STT
`ggml-large-v3-turbo-q5_0.bin` (whisper.cpp, karta) i `cohere-transcribe-2.0-nano-Q8_0.gguf` z plikiem `mmproj-…` (llama.cpp, procesor), modele tłumaczenia
`Hy-MT3-7B-IQ2.gguf` (karta 8 GB lub większa) i `Hy-MT2-1.8B-Q8_0.gguf` (mniejsza karta) i `Hy-MT2-1.8B-Q4_K_M.gguf` (procesor i grafika zintegrowana), parę TTS Chatterbox (`chatterbox-mtl-q8_0.gguf` i `codec-q8_0.gguf`, karta)
oraz głos Supertonic 3 (procesor).

Przy starcie silników aplikacja sprawdza wolną pamięć karty NVIDIA (`Placement::for_gpu`). Kartę
zajmują kolejno: rozpoznawanie mowy, głos, tłumaczenie. Reszta liczy się na procesorze, więc tryb
lokalny działa też bez karty. Większy tłumacz rusza tylko wtedy, gdy na karcie zmieszczą się wszystkie
trzy silniki; przed mszą zamknij inne programy, które używają karty. Na procesorze tłumaczy lżejszy
`Hy-MT2-1.8B-Q4_K_M.gguf` (ADR-0162); gdy RAM-u brakuje i na niego, start kończy się komunikatem.

Silnik, który padnie w trakcie transmisji, wznawia jego adapter i powtarza przerwaną wypowiedź:
raz na karcie, potem na procesorze. Zdanie, którego karta nie wypowie, mówi Supertonic.

Filtr (`denoise.rs`) działa w procesie nadawcy i czyści dźwięk przed rozpoznawaniem mowy. Wskaźnik
poziomu pokazuje dźwięk sprzed filtra. Tłumacz dostaje też zwroty ze słowniczka
`data/glossary-fr-pl.tsv`, które padły w wypowiedzi. Nowy, jednoznaczny zwrot dopisz jako wiersz
`francuski<TAB>polski`, w odmianie, w jakiej ma się pojawić w zdaniu.

Nadawca pobiera je z **naszego lustra** (`/models` serwera albo Cloudflare R2), a przy błędzie
lub timeout z **Hugging Face**. Plik częściowy to `<plik>.part`; nazwę docelową dostaje dopiero po
weryfikacji SHA-256, więc silnik nigdy nie wczyta połowy.

Silniki (STT na karcie `whisper-server`, MT i STT na procesorze `llama-server`, TTS `tts-server`) są pobierane z oficjalnych
wydań GitHub tym samym mechanizmem: archiwum z SHA-256, rozpakowanie systemowym `tar` do
`engines/<rola>-<wersja>` (ADR-0116). Na Windows po aktualizacji można ręcznie usunąć stare
`engines/stt-b5907`, `engines/stt-cpu-b5907` i `models/ggml-small.bin`; nadawca już ich nie używa. Whisper na karcie wymaga
aktualnego sterownika NVIDIA (CUDA 12.4).

Zmienne środowiskowe:

- `BROADCASTER_MODEL_MIRROR_URL` — baza lustra, np. `https://models.example.org` (R2) albo
  `https://serwer.example.org/models`. Pusta lub brak = pobieranie od razu z Hugging Face.
- `BROADCASTER_MODEL_HF_URL` — baza Hugging Face, domyślnie `https://huggingface.co` (tylko testy).

Jak dodać plik modelu:

1. Pobierz rozmiar i SHA-256 z HF LFS (`paths-info`, pole `lfs.oid`) i commit rewizji
   (`GET /api/models/<repo>`, pole `sha`).
2. Dopisz wpis do `MODELS` w `src/models.rs` (rola, repo, rewizja, plik, rozmiar, SHA-256).
3. Dopisz wiersz `<repo> <plik> <rewizja>` do `infra/models/manifest.txt` (sekcja nadawcy), żeby
   lustro `/models` miało plik. Wgranie do R2 robi właściciel: pliki do 315 MB przez
   `infra/scripts/sync-models-r2.mjs` (`wrangler r2 object put`), większe (wszystkie pliki
   nadawcy poza filtrem szumu) multipartem S3 API R2 (`rclone`). Do czasu wgrania do R2 źródłem jest `/models` serwera.

Przechwytywanie `cpal` (`capture.rs`) i enkoder MP3 (interfejs `Mp3Encoder`) są połączone w silniku
transmisji na żywo `live.rs` (wycinek 1 z #661). W trybie maszynowym `live.rs` może korzystać ze
strumieniowego rozpoznawania (`gemini_live.rs`, ADR-0123): finały wchodzą do potoku jak wynik STT,
a po utracie strumienia VAD przełącza się na rozpoznawanie fragmentami z zapasem ostatnich 20 s.
Jeszcze nie ma (część E): podłączenia start/stop
silników lokalnych do toru audio w oknie Tauri 2 (`apps/broadcaster-desktop`). Adaptery silników
lokalnych (`whisper-server`, `llama-server`, `tts-server`) i cykl życia ich procesów są w
`local_adapters.rs` (ADR-0116).

## Tryb głosu żywego tłumacza

Trzeci tryb nadawcy ([ADR-0107](../../docs/adr/0107-tryb-glosu-zywego-tlumacza.md)): mikrofon żywego tłumacza idzie prosto do `Sink` bez STT, tłumaczenia i TTS — bez modeli, kluczy i GPU. `VoicePipeline` zajmuje to samo `BroadcastSlot` co tryb maszynowy (druga transmisja dostaje `AlreadyLive`), wysyła porcje co 200 ms (pass-through albo filtr górnoprzepustowy + bramka szumu + normalizacja), a `mute()` wysyła ciszę bez zrywania strumienia. `level()` daje RMS i szczyt w dBFS, `stats()` liczy próbki, czas i błędy wyjścia (błąd nie zatrzymuje potoku). Do Icecasta trafia `Ice-Genre: voice`, a status API zwraca `mode: voice | machine`, więc `/msza` pokazuje „Tłumacz na żywo” albo „Tłumaczenie automatyczne”. Przechwytywanie `cpal` (MIT/Apache-2.0) jest w `capture.rs`, a `live.rs` spina je z potokiem i wyjściem.

## Polecenia

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets
cargo build --release
cargo deny check licenses advisories
```

Testy nie łączą się z siecią i nie potrzebują modeli: silniki to atrapy, a klient Icecasta rozmawia z lokalnym serwerem testowym na `127.0.0.1`. Fikstura `tests/fixtures/tones-16k.wav` to tony sinusoidalne i cisza (bez mowy, 5,4 s, 16 kHz mono). Test TLS (`tests/tls_sink.rs`) używa self-signed certyfikatu z `tests/fixtures/tls/` (ważny 100 lat), a nie generowanego w locie (`rcgen` nie jest zależnością).

Test z prawdziwymi modelami (`tests/real_engines.rs`) jest oznaczony `#[ignore]`. Uruchamia się lokalnie i w workflow `broadcaster-macos-models.yml`, który pobiera modele na czas próby (ADR-0140). Modele i klucze API nigdy nie trafiają do repo.

CI: `.github/workflows/broadcaster.yml` (Ubuntu i Windows).
