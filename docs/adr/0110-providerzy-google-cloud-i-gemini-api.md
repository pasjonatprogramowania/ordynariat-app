# ADR-0110: Providerzy Google Cloud (STT/TTS) i Gemini API (STT/MT/TTS) w nadawcy

- **Status:** Proponowany
- **Data:** 2026-12-20
- **Zweryfikowano z kodem:** 2026-12-20
- **Decydenci:** właściciel repozytorium (wybór obu API Google dla #606), do akceptacji w PR
- **Dotyczy:** [#606](https://github.com/pasjonatprogramowania/ordynariat-app/issues/606), [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0108](0108-metoda-doboru-ustawien-transmisji.md), [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), `apps/broadcaster/src/google_adapters.rs`, `tests/eval/live-mass/matrix.json`, `docs/architecture/sekrety.md`, `docs/architecture/rodo.md`

## Kontekst

ADR-0105 wymienia dostawców trybu online nadawcy (`Mode::Online`): Soniox (STT+MT), Inworld TTS-2 (TTS), OpenRouter (MT zapasowo) i Cloudflare Workers AI (tryb mieszany). Właściciel chce dodać obsługę **Google** jako alternatywnego dostawcy online — zarówno przez **Google Cloud Speech-to-Text / Text-to-Speech**, jak i przez **Gemini API** (jeden klucz dla STT, MT i TTS).

Ograniczenia i fakty zweryfikowane 2026-12-20:

- **Google AI Plus nie daje kredytów na API (\$0).** Kredyty miesięczne Google Cloud do Gemini API obejmują dopiero plany **Google AI Pro** (\$10/mies.) i **Google AI Ultra** (\$40–100/mies.), a standardowy trial GCP (\$300 / 90 dni) nie pokrywa Gemini API w AI Studio.
- **Gemini API Free Tier** (bez karty) ma ścisłe limity RPM/RPD (ryzyko `429` w trakcie 60-min mszy) i dopuszcza wgląd ludzi / użycie danych przez Google do ulepszania produktów. Z tego powodu Free Tier nadaje się **wyłącznie do lokalnych testów bez głosu osób postronnych**; do produkcji wymagany jest tryb płatny / billing z umową DPA.
- **Google Cloud Speech-to-Text V1** daje 60 min/mies. darmowo na konto billingowe (standard z logowaniem danych; bez logowania \$0,024/min), a **Text-to-Speech V1** daje miesięcznie 1 mln znaków (Chirp 3 HD / Neural2) albo 4 mln znaków (WaveNet / Standard). Przy ok. 40–60 tys. znaków na godzinę mszy darmowa pula Cloud TTS wystarcza na kilkanaście–kilkadziesiąt mszy miesięcznie za \$0 (wymaga konta billingowego GCP i umowy DPA).
- W `apps/broadcaster` istnieją już: `ureq 3.6`, `serde`, `serde_json`, `online_adapters::ApiKey`, `capture::Resampler` i `wav::encode_pcm16_mono`. Nie ma potrzeby dodawania nowych zależności crate.

## Decyzja

Przyjmujemy rozszerzenie listy providerów trybu online (`Mode::Online`) z ADR-0105 o **dwa niezależne zestawy adapterów Google** w module `apps/broadcaster/src/google_adapters.rs` (odbiornik `/msza`, Icecast, `Pipeline`, `Sink` i tryb `voice` pozostają bez zmian):

### 1. Google Cloud Speech-to-Text V1 i Text-to-Speech V1

- **STT (`GoogleCloudStt: Stt`):**
  - Endpoint domyślny w regionie UE: `https://europe-west4-speech.googleapis.com/v1/speech:recognize` (nadpisywalny przez `GOOGLE_CLOUD_SPEECH_URL`, np. dla atrapy w testach).
  - Format wejścia: surowe `LINEAR16` LE mono 16 kHz w base64 (`enableAutomaticPunctuation: true`), mapowanie kodu języka na BCP-47 (`fr`→`fr-FR`, `it`→`it-IT`, `es`→`es-ES`, `pt`→`pt-PT`, `de`→`de-DE`, `en`→`en-US`, `pl`→`pl-PL`).
  - Odpowiedź: złączenie `results[*].alternatives[0].transcript` spacją; puste `results` = `Ok("")`.
- **TTS (`GoogleCloudTts: Tts`):**
  - Endpoint domyślny: `https://texttospeech.googleapis.com/v1/text:synthesize`.
  - Domyślny głos: `pl-PL-Wavenet-A` (darmowa pula 4 mln znaków/mies.; można przełączyć np. na `pl-PL-Neural2-A` lub `pl-PL-Chirp3-HD-Aoede` z pulą 1 mln znaków/mies.).
  - Dzielenie długiego tekstu (> 4000 bajtów UTF-8) po granicach zdań (`.`, `!`, `?`, `\n`) i łączenie próbek.
  - Format wyjścia: `LINEAR16` (16 kHz albo 24 kHz + resampling przez `capture::Resampler` do 16 kHz mono `f32`); obsługa zarówno surowego `s16le`, jak i nagłówka `RIFF`/WAV.
- **Uwierzytelnianie:** klucz `GOOGLE_CLOUD_API_KEY` ograniczony w konsoli GCP wyłącznie do API Speech-to-Text i Text-to-Speech, wysyłany **tylko w nagłówku `X-Goog-Api-Key`** (nigdy w URL ani logach).

### 2. Gemini API (STT, MT, TTS jednym kluczem)

- Endpoint domyślny: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`.
- **Uwierzytelnianie:** klucz `GEMINI_API_KEY`, wysyłany **tylko w nagłówku `x-goog-api-key`** (nigdy w URL ani logach).
- **STT (`GeminiStt: Stt`):** model domyślny `gemini-2.5-flash` (env `GEMINI_STT_MODEL`); audio kodowane jako WAV PCM16 16 kHz mono (`encode_pcm16_mono`) w `inlineData` (`audio/wav`) + polecenie zwrócenia samej transkrypcji.
- **MT (`GeminiTranslator: Translator`):** model domyślny `gemini-2.5-flash` (env `GEMINI_MT_MODEL`); tłumaczenie `from` → `to` z opcjonalnym glosariuszem liturgicznym.
- **TTS (`GeminiTts: Tts`):** model domyślny `gemini-2.5-flash-preview-tts` (env `GEMINI_TTS_MODEL`), domyślny głos `Kore`; `generationConfig.responseModalities: ["AUDIO"]`, odpowiedź PCM 24 kHz 16-bit LE mono (lub WAV) konwertowana przez `capture::Resampler` do 16 kHz mono `f32`.

### 3. Łączenie silników, odporność i brak nowych zależności

- Każdy adapter implementuje osobno `Stt`, `Translator` albo `Tts`, więc można dowolnie mieszać dostawców (np. `GoogleCloudStt` + `OpenRouterTranslator`/`GeminiTranslator` + `GoogleCloudTts`).
- Brak klucza lub `401`/`403` zwraca `EngineError::Unavailable` bez ponawiania; `429` i `5xx` mają ograniczoną liczbę ponowień; błędy transportowe/czasowe mapowane są na `EngineError::Timeout` albo `Unavailable`; pusta odpowiedź TTS = `EngineError::Failed`.
- Klucze są owijane w `online_adapters::ApiKey` (`Debug`/`Display` = `[REDACTED]`, zerowanie na `Drop`). W produkcji mieszkają wyłącznie w magazynie sekretów aplikacji nadawcy (nigdy w repo, API ani aplikacji pielgrzyma).
- **Zero nowych zależności w `Cargo.toml`:** base64 (RFC 4648) jest zaimplementowany jako krótki czysty moduł std wewnątrz `google_adapters.rs` (~50 linii).

### 4. Szacunek kosztów / h mszy (orientacyjnie, do weryfikacji w benchmarku)

| Zestaw | STT / h | MT / h | TTS / h (~50 tys. znaków) | Razem / h po wyczerpaniu darmowej puli |
| --- | --- | --- | --- | --- |
| Google Cloud V1 (STT bez logowania + WaveNet TTS) | ~\$1,44 (pierwsze 60 min/mies. \$0 z logowaniem) | osobno (np. OpenRouter / lokalnie) | ~\$0,20 (pierwsze 4 mln zn./mies. \$0) | ~\$1,64 + MT (w puli darmowej TTS: \$0) |
| Google Cloud V1 + Chirp 3 HD TTS | ~\$1,44 | osobno | ~\$1,50 (pierwsze 1 mln zn./mies. \$0) | ~\$2,94 + MT |
| Gemini API (płatne, szacunek tokenowy) | ~\$0,18–0,30 | ~\$0,02–0,05 | ~\$1,08 | ~\$1,28–1,43 (albo kredyty AI Pro/Ultra) |
| Soniox + Inworld (ADR-0105, referencja) | — | — | — | do zmierzenia w benchmarku z kluczami |

Należy ustawić alert budżetu po stronie GCP/AI Studio przed użyciem produkcyjnym.

### 5. RODO i transfer poza EOG

- **Google Cloud (`europe-west4`):** przetwarzanie w regionie UE (z wyjątkiem endpointów globalnych TTS, które mogą przetwarzać w ramach DPA Google). Wymagane konto billingowe i zaakceptowane DPA/SCC przed transmisją z głosem osób postronnych.
- **Gemini API:** użycie produkcyjne **wyłącznie na kluczu płatnym / z billingiem** (bez wykorzystywania danych do trenowania) oraz po potwierdzeniu DPA. Free Tier tylko do testów deweloperskich na własnych/syntetycznych próbkach.
- Brak logowania audio, transkrypcji i kluczy API w nadawcy.

## Konsekwencje

### Pozytywne
- Dwa uzupełniające się tory Google w jednym module bez nowych zależności crate: darmowa miesięczna pula Cloud TTS (WaveNet/Chirp 3 HD) oraz jeden klucz Gemini API do pełnego potoku STT+MT+TTS.
- Pełna wymienność z pozostałymi silnikami `Stt`/`Translator`/`Tts` i wspólne redagowanie kluczy (`ApiKey`).
- Wpis w `tests/eval/live-mass/matrix.json` pozwala porównać jakość (WER/chrF/glosariusz) i p95 opóźnienia w istniejącym benchmarku ADR-0108.

### Negatywne / koszty
- Modele preview TTS w Gemini API (`gemini-2.5-flash-preview-tts`) mogą podlegać zmianie nazwy lub wycofaniu — nazwa modelu jest konfigurowalna przez env (`GEMINI_TTS_MODEL`).
- Dwa nowe sekrety (`GOOGLE_CLOUD_API_KEY`, `GEMINI_API_KEY`) do zarządzania w magazynie systemowym aplikacji nadawcy i rejestrze `docs/architecture/sekrety.md`.
- Wymagany pomiar rzeczywistej jakości polskiego TTS i terminologii liturgicznej oraz p95 opóźnienia w benchmarku lokalnym (testy CI używają wyłącznie atrapy HTTP).

### Neutralne
- Plan **Google AI Plus** pozostaje bez kredytów API; wybór darmowej puli Cloud TTS/STT albo klucza Gemini API należy do operatora nadawcy.
- Testy z prawdziwym Google pozostają wyłącznie lokalne (`#[ignore]`), bez kluczy w repo ani CI.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko Google Cloud STT/TTS (bez Gemini API) | Brak prostego toru „jeden klucz do STT+MT+TTS” i brak wsparcia dla kredytów AI Pro/Ultra w AI Studio. |
| Tylko Gemini API (bez Google Cloud TTS/STT) | Free Tier ma niskie RPM/RPD i ograniczenia prywatności; Cloud TTS oferuje dużą, stałą darmową pulę miesięczną (1–4 mln znaków). |
| Konto serwisowe (`GOOGLE_APPLICATION_CREDENTIALS` + OAuth JWT) w pierwszym kroku | Wymaga dodatkowych zależności kryptograficznych do podpisywania JWT i wymiany tokenów; ograniczony klucz API w nagłówku `X-Goog-Api-Key` spełnia wymagania V1 bez nowych crate'ów. |
| Dodanie zależności `base64` / `reqwest` | `ureq 3.6` i `serde_json` już są w repo; własny base64 ma ~50 linii w std (AGENTS.md § 7). |

## Powiązane

- Issues: [#606](https://github.com/pasjonatprogramowania/ordynariat-app/issues/606), [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583)
- ADR: [0105](0105-transmisja-tlumaczenia-mszy.md), [0108](0108-metoda-doboru-ustawien-transmisji.md), [0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md)
- Dokumentacja: `docs/architecture/sekrety.md`, `docs/architecture/rodo.md`, `apps/broadcaster/README.md`
