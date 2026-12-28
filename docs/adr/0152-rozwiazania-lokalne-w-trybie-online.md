# ADR-0152: Rozwiązania lokalne przeniesione do trybu online

- **Status:** Proponowany
- **Data:** 2026-12-28
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** `apps/broadcaster/src/denoise.rs`, `apps/broadcaster/src/fixed_texts.rs`, `apps/broadcaster/src/glossary.rs`, `apps/broadcaster/src/google_adapters.rs`, `apps/broadcaster/src/online_adapters.rs`, `apps/broadcaster/src/openrouter_speech.rs`, `apps/broadcaster/src/live/speech.rs`, `apps/broadcaster-desktop/src-tauri/src/broadcast.rs`, `apps/broadcaster-desktop/src-tauri/src/online_stages.rs`, #899

## Kontekst

Tryb lokalny nadawcy zyskał serię poprawek poprawiających jakość tłumaczenia mszy:

- rozpoznawanie języka każdego zdania, w tym włoskiego i łaciny (ADR-0145, #900),
- wolne wyrównanie głośności dla cichego mikrofonu (ADR-0145),
- stałe części mszy oddawane oficjalnym polskim tekstem bez pytania modelu (ADR-0137, ADR-0149),
- słowniczek liturgiczny `glossary-fr-pl.tsv` (ADR-0130),
- dziennik sesji z podglądem kroków (ADR-0146) i przyspieszanie w `Pacer` przy zaległości > 3 s (ADR-0132).

W trybie online brakowało wyrównania głośności, stałych części mszy, słowniczka oraz dziennika sesji w torze mowa na mowę. Pomiar bazowy na żywo na OpenRouter (2026-12-28, pierwsze 25 s nagrania `msza300.m4a` + 8 zdań FR/IT/LA) wykazał dwa poważne błędy:

1. Na cichym mikrofonie (RMS `0,00263`) `OpenRouterSpeechTranslator` nie zwrócił ani jednego słowa ani sekundy dźwięku (`0,00 s`).
2. `OpenRouterTranslator` dla `Le Seigneur soit avec vous.`, `Seigneur, prends pitié.` oraz `Dominus vobiscum.` zwrócił łacińską halucynację `Panem nostrum cotidianum da nobis hodie.`.

## Decyzja

Przyjmujemy przeniesienie sprawdzonych rozwiązań lokalnych do trybu online bez dodawania nowych zależności i bez uruchamiania sieciowego filtra szumu DPDFNet w torze online:

1. **Język każdego zdania (FR, IT, LA):** już włączony w trybie online przez PR #948 (#900).
2. **Cichy mikrofon (`LeveledSource`):** wyeksportowany w `denoise.rs` bez modelu ONNX. W `broadcast.rs` tor `TranslationMode::MachineOnline` owija źródło w `LeveledSource`, a `live/speech.rs` wywołuje `source.clean(&mut samples)` po `watch.observe(...)` (wskaźnik poziomu i zapis surowego audio widzą sygnał sprzed wzmocnienia).
3. **Filtr szumu DPDFNet w online:** na razie nie włączamy. Brak pliku `dpdfnet*.onnx` w środowisku pomiarowym i ryzyko zniekształcenia mowy przed modelami chmurowymi (które mają własne odszumianie); samo `LeveledSource` rozwiązuje problem cichego mikrofonu bez pliku modelu i bez obciążenia CPU.
4. **Stałe części mszy w torze 3 etapów (`FixedTextsTranslator<T>`):** owija tworzony translator w `online_stages.rs` (`Gemini`, `OpenRouter`, `Workers AI`). Dla FR/IT/LA -> PL zwraca oficjalny tekst bez wywołania sieciowego (`0 ms` do sieci, koszt `$0`). Przy pustym `previous` i w `translate()` resetuje miejsce w modlitwie.
5. **Słowniczek liturgiczny (`glossary.rs`):**
   - `format_prompt_terms(text, from, to)` dopisuje pasujące pary z `glossary-fr-pl.tsv` do `GeminiTranslator` oraz do komunikatu `system` w `OpenRouterTranslator` (wyłącznie statyczne dane z pliku TSV, nigdy tekst z mikrofonu).
   - `speech_instruction_glossary(from, to)` dopisuje zwięzłą listę najważniejszych odpowiedzi stałych FR/IT/LA -> PL i zakaz dopowiadania nieusłyszanych zdań do instrukcji `OpenRouterSpeechConfig` (tylko gdy językiem docelowym jest `pl`).
6. **Dziennik sesji w trybie mowa na mowę (`live/speech.rs`):** tury rejestrowane przez `session_log::caught`, `step(Playing/Sent/Paused/Silent)` (z buforowaniem tekstu z limitem znaków, bez cofania stanu `Playing` i bez zapisu JSONL na każdy token) oraz `session_log::event` dla błędów i przerw połączenia.
7. **Nadrabianie zaległości (`Pacer`) i kontekst fragmentów:** potwierdzone testami (`speech_mode_pacer_speeds_up_backlog_over_three_seconds_without_dropping`, testy ochrony delimitera kontekstu dla `GeminiTranslator` i `OpenRouterTranslator`).

## Pomiary przed i po zmianie (OpenRouter na żywo, 2026-12-28)

### Tor 3 etapów — `OpenRouterTranslator` (zdania FR, IT, LA -> PL)

| Zdanie | Przed zmianą | Po zmianie |
| --- | --- | --- |
| `[fr]` `Le Seigneur soit avec vous.` | `Panem nostrum cotidianum da nobis hodie.` (865 ms) | `Pan z wami.` (15 ms, bez sieci) |
| `[fr]` `Seigneur, prends pitié.` | `Panem nostrum cotidianum da nobis hodie.` (495 ms) | `Panie, zmiłuj się nad nami.` (1 ms, bez sieci) |
| `[fr]` `Agneau de Dieu, qui enlèves les péchés du monde, prends pitié de nous.` | `Baranku Boży, który gładzisz grzechy świata, zmiłuj się nad nami.` (575 ms) | `Baranku Boży, który gładzisz grzechy świata, zmiłuj się nad nami.` (6 ms, bez sieci) |
| `[it]` `Il Signore sia con voi.` | `Pan z Wami.` (414 ms) | `Pan z wami.` (2 ms, bez sieci) |
| `[la]` `Dominus vobiscum.` | `Panem nostrum cotidianum da nobis hodie.` (727 ms) | `Pan z wami.` (1 ms, bez sieci) |
| `[fr]` `Lecture du livre du prophète Isaïe.` | `Czytanie księgi proroka Izajasza.` (408 ms) | `Czytanie z Księgi proroka Izajasza.` (774 ms, ze słowniczkiem) |
| `[fr]` `Évangile de Jésus-Christ selon saint Luc.` | `Słowa Ewangelii według Świętego Łukasza.` (391 ms) | `Słowa Ewangelii według świętego Łukasza.` (1 ms, bez sieci) |
| `[fr]` `Car il n'y avait pas de place pour eux dans la salle commune.` | `Gdyż nie było dla nich miejsca w gospodzie.` (359 ms) | `Gdyż nie było dla nich miejsca w gospodzie.` (520 ms) |

### Mowa na mowę — `OpenRouterSpeechTranslator` (pierwsze 25 s `msza300.m4a`)

| Wariant | RMS wejścia | Pierwszy dźwięk | Długość audio | Zgubione | Uwaga |
| --- | --- | --- | --- | --- | --- |
| Przed zmianą, głośne | `0,06564` | `12 944 ms` | `15,05 s` | `0 ms` | Poprawna treść (`papieżem Leo XIII`) |
| Po zmianie, głośne | `0,06572` | `12 540 ms` | `15,62 s` | `0 ms` | Poprawna treść (`papieżem Leonem XIV`) |
| Przed zmianą, ciche | `0,00263` | brak | `0,00 s` | `0 ms` | Brak tłumaczenia (cisza) |
| Po zmianie, ciche (`LeveledSource`) | `0,03186` | `12 644 ms` | `16,07 s` | `0 ms` | Pełne tłumaczenie (`papieżem Leonem XIV`) |

- **Koszt pomiaru:** łącznie ok. `$0,0094` za 4 przebiegi po 25 s audio (z czego realnie głośne 3 przebiegi + 16 zapytań MT), co w zaokrągleniu odpowiada rządowi `~$0,30–$0,50` za godzinę przy ciągłym strumieniu (zależnie od udziału ciszy i stałych części mszy). Tryb lokalny ma koszt `$0`/h za API, ale wymaga karty NVIDIA.
- **Niezmierzone na żywo w tej sesji:** Gemini (Live i REST), Google Cloud STT/TTS, Soniox, Inworld i Workers AI — brak kluczy API w środowisku. Zachowanie `FixedTextsTranslator` i słowniczka w tych ścieżkach jest sprawdzone testami z atrapami HTTP/WS.

## Konsekwencje

### Pozytywne
- Cichy mikrofon (`RMS ~0,003`) przestaje znikać w trybie online.
- Stałe odpowiedzi mszalne FR/IT/LA -> PL nie są już halucynowane przez model i wracają w 1–15 ms bez kosztu API.
- Tryb mowa na mowę ma widoczny przebieg tur w dzienniku sesji (`session_log`).

### Negatywne / koszty
- Instrukcja słowniczka w `OpenRouterSpeechConfig` dodaje ok. 250 tokenów do `session.update` na początku każdej sesji.
- Brak pomiaru wpływu filtra szumu DPDFNet w torze online (decyzja odłożona do czasu próby na zaszumionym nagraniu z plikiem ONNX).

### Neutralne
- W torze `OpenRouterSpeech` model nadal nie zwraca osobnej transkrypcji wejścia (`input_len = 0` w obu przebiegach).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Włączenie pełnego DPDFNet ONNX w online | Brak pliku modelu w środowisku pomiarowym i ryzyko zniekształcenia mowy przed usługami chmurowymi |
| Wstrzyknięcie całego `glossary-fr-pl.tsv` (100 wierszy) do `OpenRouterSpeech` | Zwiększa koszt i ryzyko przeładowania krótkiej instrukcji modelu czasu rzeczywistego |
| Zostawienie stałych części mszy wyłącznie modelowi MT | W pomiarze bazowym OpenRouter zwrócił identyczną łacińską halucynację dla trzech różnych wezwań mszalnych |

## Powiązane

- Issues: #899, #672, #897, #898
- ADR-y: `docs/adr/0130-filtr-szumu-i-slowniczek.md`, `docs/adr/0132-nadrabianie-zaleglosci-mowa.md`, `docs/adr/0137-stale-czesci-mszy.md`, `docs/adr/0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md`, `docs/adr/0146-dziennik-sesji-i-zrodlo-z-pliku.md`
