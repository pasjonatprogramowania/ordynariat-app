# ADR-0083: Większe modele ONNX i macierz wsparcia przeglądarek

- **Status:** Zastąpiony przez ADR-0103
- **Data:** 2026-12-13
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md), [ADR-0080](0080-cloudflare-workers-ai-provider.md), [ADR-0082](0082-lustro-modeli-i-wybor-zrodla.md), issue #484, `packages/shared/src/localModels.ts`, `packages/shared/src/cloudflareAi.ts`

## Kontekst

Dotychczasowy wybór modeli lokalnych obejmował wyłącznie małe warianty mobilne: Asystent (`small` Qwen3.5-0.8B ~570 MB, `standard` Qwen3-0.6B ~620 MB, `medium` Bielik-1.5B ~1,18 GB), Msza na żywo (`fast` Whisper base ~150 MB, `accurate` Whisper small ~521 MB, `precise` z błędnym 401 repo `onnx-community/whisper-medium`) oraz stałe pojedyncze modele OCR (`OCRia-nano-1` ~1,5 MB) i tłumaczenia (`m2m100_418M` ~600 MB).

Użytkownicy na komputerach i mocniejszych telefonach (8+ GB RAM z WebGPU) potrzebują opcjonalnych większych modeli klasy **Duży** i **Duży+** (ok. 1,5–5 GB) z wyraźnym rozróżnieniem wymagań pamięciowych, bezpiecznym zwalnianiem poprzedniego modelu przy przełączeniu i automatycznym cofnięciem do domyślnego wariantu mobilnego przy OOM lub braku wsparcia WebGPU.

Jednocześnie nie wolno dodawać modeli „na wiarę": w przeglądarce Chromium pojedynczy plik `.onnx_data` większy niż 2 GiB przekracza limit `ArrayBuffer`/WASM32, a niestandardowe architektury spoza `@huggingface/transformers` (v4.3.2) nie uruchamiają się w standardowym workerze.

## Decyzja

Przyjmujemy rozszerzenie rejestru modeli lokalnych w `packages/shared/src/localModels.ts` i `packages/shared/src/cloudflareAi.ts` bez zastępowania istniejących modeli podstawowych (`Mały`, `Mały+`, `Średni`):

### 1. Zweryfikowana macierz wsparcia (`@huggingface/transformers@4.3.2`, stan 2026-12-13)

Każdy model przeszedł weryfikację na desktopie w `@huggingface/transformers@4.3.2`: `AutoConfig.from_pretrained`, `AutoTokenizer.from_pretrained` (z testem polskiego promptu i `apply_chat_template` dla LLM), `AutoProcessor` (dla VLM/STT) oraz weryfikację obecności i limitu `< 2 GiB` per shard (`Range: bytes=0-63` z Hugging Face).

| Kategoria | Poziom | Repozytorium HF | Pipeline | GPU (`dtype`) | WASM (`dtype`) | Pobieranie (MB) | Szac. RAM (MB) | Maks. shard (MB) | Licencja | Ostrzeżenie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Asystent | `small` (Mały) | `onnx-community/Qwen3.5-0.8B-Text-ONNX` | `text-generation` | `q4f16` | `q4` | 570 | 1200 | 570 | `Apache-2.0` | `none` |
| Asystent | `standard` (Mały+, domyślny) | `onnx-community/Qwen3-0.6B-ONNX` | `text-generation` | `q4f16` | `q8` | 620 | 1300 | 620 | `Apache-2.0` | `none` |
| Asystent | `medium` (Średni) | `dx0ne/Bielik-1.5B-v3.0-Instruct-onnx-q4` | `text-generation` | `q4` | `q4` | 1180 | 2400 | 1180 | `Apache-2.0` | `medium` |
| Asystent | `mediumPlus` (Średni+) | `onnx-community/Qwen3.5-2B-ONNX` | `text-generation` | `q4f16` | `q4` | 1320 / 1465 | 3200 | 1153 | `Apache-2.0` | `medium` |
| Asystent | `large` (Duży) | `onnx-community/Qwen3-4B-Instruct-2507-ONNX` | `text-generation` | `q4f16` | `q4` | 2756 / 3779 | 6200 | 1997 | `Apache-2.0` | `high` |
| Asystent | `largePlus` (Duży+) | `onnx-community/gemma-4-E4B-it-ONNX` | `text-generation` | `q4f16` | `q4` | 4679 / 5356 | 8500 | 1997 | `Apache-2.0` | `high` |
| STT (Msza) | `fast` (Mały, domyślny) | `onnx-community/whisper-base` | `automatic-speech-recognition` | `q8` | `q8` | 150 | 550 | 100 | `Apache-2.0` | `none` |
| STT (Msza) | `accurate` (Średni) | `onnx-community/whisper-small` | `automatic-speech-recognition` | `q8` | `q8` | 480 | 1200 | 294 | `MIT` | `none` |
| STT (Msza) | `precise` (Precyzyjny) | `Xenova/whisper-medium` | `automatic-speech-recognition` | `q4f16` | `q8` | 1107 / 1571 | 2800 | 441 | `Apache-2.0` | `medium` |
| STT (Msza) | `large` (Duży) | `onnx-community/whisper-large-v3-turbo` | `automatic-speech-recognition` | `q4f16` | `q8` | 899 / 1861 | 3200 | 615 | `MIT` | `high` |
| STT (Msza) | `largePlus` (Duży+) | `Xenova/whisper-large-v3` | `automatic-speech-recognition` | `q8` | `q8` | 3129 | 5600 | 873 | `Apache-2.0` | `high` |
| OCR | `standard` (Mały, domyślny) | `llamaindex/OCRia-nano-1` | `ocr-wasm` | — | `fp32` | 2 | 120 | 2 | `Open RAIL-M` | `none` |
| OCR | `large` (Duży) | `onnx-community/Florence-2-large-ft` | `image-text-to-text` | `q4f16` | `q8` | 820 / 1257 | 2600 | 349 | `MIT` | `high` |
| OCR | `largePlus` (Duży+) | `onnx-community/Qwen2-VL-2B-Instruct` | `image-text-to-text` | `q4f16` | `q8` | 2545 / 2334 | 5200 | 1474 | `Apache-2.0` | `high` |
| Tłumaczenie | `standard` (Mały, domyślny) | `Xenova/m2m100_418M` | `translation` | `q8` | `q8` | 600 | 1400 | 600 | `MIT` | `none` |
| Tłumaczenie | `large` (Duży) | `Xenova/nllb-200-distilled-600M` | `translation` | `q4f16` | `q8` | 1726 | 3200 | 453 | `CC-BY-NC-4.0` | `high` |
| Tłumaczenie | `largePlus` (Duży+) | `nssim516/nllb-200-distilled-1.3B-ONNX` | `translation` | — | `q8` | 1575 | 3800 | 839 | `CC-BY-NC-4.0` | `high` |

Poprawka błędu z #482: `onnx-community/whisper-medium` zwracało HTTP 401 na Hugging Face — zastępujemy je zweryfikowanym `Xenova/whisper-medium` (`Apache-2.0`).

### 2. Decyzje „odłożyć” (z dowodem weryfikacji)

| Kandydat | Decyzja | Dowód techniczny |
| --- | --- | --- |
| `jglowa/Bielik-4.5B-v3.0-Instruct-ONNX-INT4` | Odłożyć w przeglądarce | `AutoConfig`/`AutoTokenizer` przechodzą na desktopie (`llama`, `len=11`), ale `onnx/model_q4.onnx_data` ma 2653 MB w jednym pliku (`> 2 GiB` limit `ArrayBuffer`/WASM32 w Chromium) oraz `apply_chat_template()` rzuca błąd z powodu braku `chat_template` w `tokenizer_config.json`. |
| `onnx-community/nemotron-3.5-asr-streaming-0.6b-onnx-int4` | Odłożyć | Zwraca błąd lokalizacji standardowego `config.json` i używa niestandardowego transducera (`encoder`/`decoder`/`joint` + `silero_vad`); brak symbolu `nemotron` w `@huggingface/transformers@4.3.2`. |
| `andrewleech/qwen3-asr-0.6b-onnx` / `Qwen3-ASR-1.7B` | Odłożyć | `model_type: qwen3_asr` nie występuje w `@huggingface/transformers@4.3.2` (`qwen3_asr` = 0 dopasowań w `transformers.node.mjs`) i wymaga własnego runtime encodera/decodera. |
| `kotodub-studio/nllb-200-distilled-1.3B-onnx-q8` | Odłożyć | Pojedynczy plik `decoder_model_merged_quantized.onnx_data` ma 2105 MB (`> 2 GiB`); wybrano `nssim516/nllb-200-distilled-1.3B-ONNX` (maks. shard 839 MB). |

### 3. Reguły pamięci, ostrzeżeń i awaryjnego cofania

- **Jeden duży model w pamięci:** przed załadowaniem wybranego modelu worker jawnie wywołuje `dispose()` dla poprzednich sesji LLM / ASR / MT / OCR, żeby dwie wielogigabajtowe sesje nie współistniały w RAM/VRAM.
- **Ostrzeżenia w UI:** ocena zgodności urządzenia (`assessModelCompatibility`) informuje o braku WebGPU, ograniczonej pamięci (`navigator.deviceMemory`), ekranie mobilnym i wolnym CPU/WASM oraz pokazuje szacowany RAM, zalecany backend (`WebGPU` / `WASM`) i licencję.
- **Automatyczne cofnięcie (fallback):** błąd OOM (`RangeError`, `Allocation failed`) lub błąd alokacji WebGPU czyści sesje i przywraca bezpieczny model domyślny (`standard` dla asystenta/OCR/MT, `fast` dla mszy na żywo) z czytelnym komunikatem po polsku.
- **Zero wag w initial JS:** żaden plik ONNX ani ciężki tokenizer nie trafia do startowego bundla Vite; wagi pobierane są wyłącznie na jawne kliknięcie użytkownika.

## Konsekwencje

### Pozytywne
- Pełne warianty `Duży` i `Duży+` działają po stronie klienta dla asystenta, STT mszy, OCR i MT bez utraty lekkich wariantów mobilnych (`Mały`, `Mały+`, `Średni`).
- Każdy model w UI mieści wszystkie shardy poniżej 2 GiB i ma potwierdzone mapowanie w `@huggingface/transformers@4.3.2`.
- Błąd HTTP 401 w `whisper-medium` został wyeliminowany.

### Negatywne / koszty
- Warianty NLLB-200 mają licencję `CC-BY-NC-4.0` (niekomercyjną) i są używane wyłącznie na wyraźny wybór użytkownika, z jawną etykietą licencji w UI.
- Duże modele `Duży+` (3–5 GB) mogą nie zmieścić się w pamięci starszych telefonów — stąd twarde ostrzeżenia i automatyczny fallback przy OOM.

### Neutralne
- Stare warianty `Mały`, `Mały+` i `Średni` pozostają domyślne na urządzeniach mobilnych, nie zmieniając dotychczasowych testów E2E i zachowania offline.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Włączenie `jglowa/Bielik-4.5B` bez shardingu `< 2 GiB` | Pojedynczy blob 2653 MB wywołuje `RangeError` w `ArrayBuffer` Chromium i brakuje mu `chat_template`. |
| Własny runtime WebGPU poza `Transformers.js` dla Nemotron/Qwen3-ASR | Wymaga utrzymania własnego dekodera CTC/Transducer i dublowania sesji ORT (~15 MB+ kodu i ryzyko wycieków pamięci). |
| Zastąpienie modeli mobilnych dużymi | Złamałoby działanie na typowych telefonach pielgrzymów (3–4 GB RAM) i wymagania #484. |

## Powiązane

- Issues: #481, #484
- Dokumentacja: [`docs/adr/README.md`](README.md)
