# Nadawca transmisji tłumaczenia mszy

Aplikacja organizatora na Windows, Linux i macOS ([ADR-0105](../../docs/adr/0105-transmisja-tlumaczenia-mszy.md), issue #583, część E). Przechwytuje dźwięk mszy, tnie go na wypowiedzi, tłumaczy (STT → tłumaczenie → TTS) i wysyła strumień do Icecasta. Pielgrzymi słuchają w `/msza` aplikacji.

## Stan

Jest rdzeń w Rust z dwiema zależnościami (`ureq` do HTTPS, `sha2` do SHA-256), z testami:

| Moduł         | Co robi                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `chunking.rs` | VAD i cięcie na wypowiedzi — algorytm 1:1 z dawnego `liveTranslation.ts` (te same testy) |
| `models.rs`   | pobieranie modeli z lustra z zapasem Hugging Face (ADR-0106): SHA-256, Range, anulowanie |
| `queue.rs`    | kolejka z backpressure: przy zatorze pomija najstarszą wypowiedź i liczy pominięcia      |
| `pipeline.rs` | interfejsy `Stt`, `Translator`, `Tts`, tryb lokalny / online, przełączanie bez restartu  |
| `session.rs`  | najwyżej jedna transmisja w aplikacji                                                    |
| `sink.rs`     | interfejs `Sink` i klient źródła Icecasta (`PUT`, token nadawcy z API jako hasło)        |
| `wav.rs`      | odczyt i zapis WAV PCM16 mono                                                            |

## Modele (ADR-0106)

Tryb lokalny potrzebuje czterech plików Q8_0 (STT, tłumaczenie, TTS + codec, razem 3,45 GB).
Nadawca pobiera je z **naszego lustra** (`/models` serwera albo Cloudflare R2), a przy błędzie
lub timeout z **Hugging Face**. Plik częściowy to `<plik>.part`; nazwę docelową dostaje dopiero po
weryfikacji SHA-256, więc silnik nigdy nie wczyta połowy.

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
   `infra/scripts/sync-models-r2.mjs` (`wrangler r2 object put`), większe (wszystkie 4 pliki
   nadawcy) multipartem S3 API R2 (`rclone`). Do czasu wgrania do R2 źródłem jest `/models` serwera.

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
