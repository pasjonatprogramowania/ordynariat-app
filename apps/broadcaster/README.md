# Nadawca transmisji tłumaczenia mszy

Aplikacja organizatora na Windows, Linux i macOS ([ADR-0105](../../docs/adr/0105-transmisja-tlumaczenia-mszy.md), issue #583, część E). Przechwytuje dźwięk mszy, tnie go na wypowiedzi, tłumaczy (STT → tłumaczenie → TTS) i wysyła strumień do Icecasta. Pielgrzymi słuchają w `/msza` aplikacji.

## Stan

Jest rdzeń w Rust bez zależności zewnętrznych, z testami:

| Moduł         | Co robi                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| `chunking.rs` | VAD i cięcie na wypowiedzi — algorytm 1:1 z dawnego `liveTranslation.ts` (te same testy)                           |
| `queue.rs`    | kolejka z backpressure: przy zatorze pomija najstarszą wypowiedź i liczy pominięcia                                |
| `pipeline.rs` | interfejsy `Stt`, `Translator`, `Tts`, tryb lokalny / online, przełączanie bez restartu                            |
| `session.rs`  | najwyżej jedna transmisja w aplikacji                                                                              |
| `sink.rs`     | interfejs `Sink`, tryb `StreamMode` (`Ice-Genre`) i klient źródła Icecasta (`PUT`, token nadawcy z API jako hasło) |
| `voice.rs`    | tryb głosu żywego tłumacza: porcje 200 ms, filtr górnoprzepustowy, bramka szumu, normalizacja, pauza i poziom      |
| `wav.rs`      | odczyt i zapis WAV PCM16 mono                                                                                      |

Jeszcze nie ma (część E): okna Tauri 2, przechwytywania `cpal`, kodowania MP3, silników lokalnych (CrispASR, `llama-server`, `tts-server` jako procesy pomocnicze) i chmurowych.

## Tryb głosu żywego tłumacza

Trzeci tryb nadawcy ([ADR-0107](../../docs/adr/0107-tryb-glosu-zywego-tlumacza.md)): mikrofon żywego tłumacza idzie prosto do `Sink` bez STT, tłumaczenia i TTS — bez modeli, kluczy i GPU. `VoicePipeline` zajmuje to samo `BroadcastSlot` co tryb maszynowy (druga transmisja dostaje `AlreadyLive`), wysyła porcje co 200 ms (pass-through albo filtr górnoprzepustowy + bramka szumu + normalizacja), a `mute()` wysyła ciszę bez zrywania strumienia. `level()` daje RMS i szczyt w dBFS, `stats()` liczy próbki, czas i błędy wyjścia (błąd nie zatrzymuje potoku). Do Icecasta trafia `Ice-Genre: voice`, a status API zwraca `mode: voice | machine`, więc `/msza` pokazuje „Tłumacz na żywo” albo „Tłumaczenie automatyczne”. Interfejs `AudioInput` jest gotowy; przechwytywanie `cpal` (MIT/Apache-2.0) dojdzie z oknem Tauri.

## Polecenia

```bash
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets
cargo build --release
cargo deny check licenses advisories
```

Testy nie łączą się z siecią i nie potrzebują modeli: silniki to atrapy, a klient Icecasta rozmawia z lokalnym serwerem testowym na `127.0.0.1`. Fikstura `tests/fixtures/tones-16k.wav` to tony sinusoidalne i cisza (bez mowy, 5,4 s, 16 kHz mono).

Testy z prawdziwymi modelami będą tylko lokalne, oznaczone `#[ignore]`; modele i klucze API nigdy nie trafiają do repo ani do CI.

CI: `.github/workflows/broadcaster.yml` (Ubuntu i Windows).
