# Nadawca transmisji tłumaczenia mszy

Aplikacja organizatora na Windows, Linux i macOS ([ADR-0103](../../docs/adr/0103-transmisja-tlumaczenia-mszy.md), issue #583, część E). Przechwytuje dźwięk mszy, tnie go na wypowiedzi, tłumaczy (STT → tłumaczenie → TTS) i wysyła strumień do Icecasta. Pielgrzymi słuchają w `/msza` aplikacji.

## Stan

Jest rdzeń w Rust bez zależności zewnętrznych, z testami:

| Moduł         | Co robi                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `chunking.rs` | VAD i cięcie na wypowiedzi — algorytm 1:1 z dawnego `liveTranslation.ts` (te same testy) |
| `queue.rs`    | kolejka z backpressure: przy zatorze pomija najstarszą wypowiedź i liczy pominięcia      |
| `pipeline.rs` | interfejsy `Stt`, `Translator`, `Tts`, tryb lokalny / online, przełączanie bez restartu  |
| `session.rs`  | najwyżej jedna transmisja w aplikacji                                                    |
| `sink.rs`     | interfejs `Sink` i klient źródła Icecasta (`PUT`, token nadawcy z API jako hasło)        |
| `wav.rs`      | odczyt i zapis WAV PCM16 mono                                                            |

Jeszcze nie ma (część E): okna Tauri 2, przechwytywania `cpal`, kodowania MP3, silników lokalnych (CrispASR, `llama-server`, `tts-server` jako procesy pomocnicze) i chmurowych.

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
