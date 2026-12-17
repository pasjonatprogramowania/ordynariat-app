# ADR-0061: Opcjonalny weryfikator tłumaczeń — mały model językowy ONNX w przeglądarce

- **Status:** Zastąpiony przez ADR-0103
- **Data:** 2026-12-04
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue #356, [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), `packages/shared/src/translator.ts`, `apps/web/src/features/translator/localTranslator.worker.ts`, `apps/web/src/composables/useLocalTranslator.ts`, `apps/web/src/views/TranslatorView.vue`, `tests/eval/translation/`

## Kontekst

Tłumacz z ADR-0059 (`Xenova/m2m100_418M`, ONNX `q8`) tłumaczy fragmentami do 420 znaków.
Na tekstach z OCR zdarzają się zdania bez sensu, zła odmiana, kalki i urwane zdania.
Pielgrzymi (30–70 lat) sami nie ocenią, czy tłumaczenie jest wiarygodne.

Wymagania (issue #356):
- drugi, **opcjonalny** etap: mały model ocenia każdy fragment i proponuje poprawkę;
- osobne pobranie i usunięcie wag, przełącznik domyślnie **wyłączony**;
- bez przełącznika i bez modelu workflow identyczny jak dziś;
- wiele języków: `TRANSLATOR_LANGUAGES` to 80 kodów, część wspólna m2m100 (100 języków)
  i Qwen3 (119 języków), z pierwszeństwem `fr`, `pl`, `en`, `de`, `it`, `es`, `uk`;
- działanie na telefonie w przeglądarce: WebGPU, a bez niego CPU (WASM);
- offline po pobraniu, zero zewnętrznych API (RODO, `AGENTS.md § 5`);
- licencja z allowlisty (`MIT`, `Apache-2.0`, `BSD`, `ISC`).

## Decyzja

Przyjmujemy **`onnx-community/Qwen3-0.6B-ONNX`** (Apache-2.0, 119 języków) uruchamiany
przez **`@huggingface/transformers`** (już w stacku, ADR-0059) w tym samym Web Workerze.
Format **ONNX**, nie GGUF.

1. **Warianty wag zależne od urządzenia** (wybór w workerze przy pobraniu i ładowaniu):
   - adapter WebGPU z funkcją `shader-f16` → `device: 'webgpu'`, `dtype: 'q4f16'`
     (`onnx/model_q4f16.onnx`, ~570 MB); Transformers.js nie sprawdza `shader-f16` dla q4f16,
     więc robi to worker;
   - w pozostałych przypadkach → `device: 'wasm'`, `dtype: 'q8'` (`onnx/model_quantized.onnx`, ~618 MB);
   - gdy q4f16 nie wstanie na danym GPU, worker próbuje q8 (kolejność z `verifierLoadPlan`)
     i w tej sesji nie próbuje już wariantu z cache, który zawiódł (także po usunięciu modelu,
     bo awaria GPU nie zależy od plików); przerwane pobieranie nie jest awarią wariantu;
   - offline (bez pobierania) ładowany jest tylko wariant obecny w Cache Storage.
2. **Jednostka weryfikacji = fragment tłumaczenia m2m100** (≤ 420 znaków, zwykle 1–3 zdania).
   Wyrównanie zdań źródła i przekładu jest zawodne, a fragment jest już parą źródło–przekład.
3. **Kontrakt wyjścia modelu:** JSON `{"ok":true}` albo `{"ok":false,"fix":"..."}`.
   Myślenie Qwen3 wyłączone w szablonie czatu (`enable_thinking: false`; sam `/no_think` model 0.6B
   ignoruje), dekodowanie zachłanne, limit nowych tokenów
   proporcjonalny do długości fragmentu. Parser w `packages/shared` (zod) usuwa blok
   `<think>`, wyciąga pierwszy obiekt JSON i odrzuca poprawkę, która:
   - jest pusta albo identyczna z przekładem;
   - ma długość poza zakresem 0,5–2× przekładu;
   - gubi którąkolwiek liczbę ze źródła (godziny, daty, numery).
   Odrzucona poprawka → fragment oznaczony „Sprawdź ten fragment" bez propozycji.
   Nieczytelna odpowiedź → stan „nie sprawdzono", nigdy cicha podmiana. Podsumowanie w UI
   podaje liczbę niesprawdzonych fragmentów; „brak problemów" tylko gdy każdy fragment jest ok.
4. **UI nie podmienia tekstu.** Tłumaczenie pokazuje się od razu jak dziś; weryfikacja
   biegnie po nim i oznacza wątpliwe fragmenty, pokazując oryginał przekładu i propozycję.
5. **Jeden duży model w pamięci naraz:** przed załadowaniem weryfikatora worker zwalnia
   pipeline m2m100 i odwrotnie. Ponowne załadowanie z Cache Storage trwa sekundy, a dwa
   modele po ~0,5 GB na telefonie z 4 GB RAM grożą zabiciem karty.
6. **Przechowywanie:** wagi w tym samym `transformers-cache` co m2m100; usunięcie
   weryfikatora kasuje tylko wpisy z identyfikatorem modelu. „Usuń modele" z ADR-0059
   kasuje cały cache, więc usuwa też weryfikator. Stan przełącznika w `localStorage`
   (`ordynariat:local-translator:verify-v1`).
7. **Ewaluacja:** `promptfoo` (MIT) uruchamiany jako `npx promptfoo@0.126.0` z
   przypiętą wersją, **bez** wpisu w `package.json` (nie wydłuża `npm ci` w CI, nie trafia
   do bundla). Konfiguracja i zbiór w `tests/eval/translation/`. Wariant A = sam m2m100,
   B = m2m100 + weryfikator, oba przez ten sam kod (`transformers.js` w Node). Sędzia
   `llm-rubric`: lokalny większy model przez Ollamę (bez zewnętrznych API), walidowany na
   zestawie znanych dobrych i złych tłumaczeń. Raport w PR. Druga ewaluacja
   (`book-eval.mjs`) mierzy OCR i tłumaczenie na tekście książki z domeny publicznej
   (druk i pismo odręczne, fr/en/pl).
8. **Niewyraźny OCR:** przed tłumaczeniem worker ocenia wynik OCR funkcją
   `assessOcrQuality` (`packages/shared`, bez modelu): odsetek słów funkcyjnych języka
   źródłowego, odsetek tokenów-śmieci (cyfry w słowie, brak samogłosek, litery spoza
   alfabetu) i średnia pewność silnika OCR. `unreadable` tylko przy dowodzie zniekształcenia:
   śmieci przy prawie zerowym udziale słów funkcyjnych, > 35% śmieci albo pismo łacińskie
   dla języka o innym piśmie (np. `uk`, `ru`, `el`). Mało słów funkcyjnych w długim tekście
   (≥ 20 słów) daje `poor`; krótkie, czyste napisy (tabliczki, godziny) przechodzą jako `good`.
   Godziny i przedziały (`9h-18h`, `9:30am`), kody wyjść (`A4`, `3B`), numery (`N°3`) i złożenia
   (`2-osobowe`) nie są śmieciami, a blokada wymaga co najmniej dwóch zniekształconych tokenów.
   Ocena `unreadable` wstrzymuje tłumaczenie
   (błąd `OCR_UNCLEAR`), bo m2m100 z nieczytelnego tekstu tworzy płynną, ale zmyśloną
   treść. Ocena `poor` tłumaczy i pokazuje ostrzeżenie. W obu przypadkach pielgrzym może
   przenieść rozpoznany tekst do pola ręcznego i poprawić go przed tłumaczeniem.

## Konsekwencje

### Pozytywne
- Zero nowych zależności produkcyjnych; ten sam worker, CSP (`connect-src` HF z ADR-0059)
  i Cache Storage.
- Jeden model obsługuje wszystkie języki tłumacza.
- Domyślnie wyłączone: brak wpływu na pobieranie, bundle startowy i obecny workflow.

### Negatywne / koszty
- Dodatkowe ~0,6 GB na urządzeniu po świadomym pobraniu.
- Na CPU (WASM) generacja jest wolna (rząd kilku tokenów/s): weryfikacja długiego
  dokumentu może trwać minuty. UI pokazuje postęp i nie blokuje wyniku tłumaczenia.
- Zwalnianie modeli przy przełączaniu wydłuża kolejne tłumaczenie o czas wczytania z cache.
- Model 0,6B myli się: weryfikator jest podpowiedzią, nie gwarancją. Próg wdrożenia
  i regresję mierzy promptfoo.
- Pomiary na 3 fizycznych urządzeniach (Android średniej klasy, iPhone, laptop) wykonuje
  człowiek; do tego czasu liczby czasu i pamięci pochodzą z Node i przeglądarki desktopowej.

### Neutralne
- Sędzia (Qwen3-8B) jest z tej samej rodziny co weryfikator. Ryzyko preferencji własnej
  rodziny ogranicza walidacja sędziego i metryka referencyjna chrF niezależna od LLM.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| GGUF + `wllama` (llama.cpp WASM) | Najlepszy CPU i Firefox, ale nowa zależność, osobny worker i runtime; ONNX pokrywa WebGPU i WASM jednym stosem. Do ponownej oceny, jeśli pomiar WASM na telefonach okaże się nieużywalny. |
| Bielik 1.5B v3.0 Instruct (GGUF, Apache-2.0) | Świetny polski, ale tylko GGUF (wymusza `wllama`), ~1 GB i słabszy w innych kierunkach niż `→ pl`. |
| `onnx-community/gemma-3-1b-it-ONNX` | Licencja Gemma spoza allowlisty. |
| `onnx-community/Qwen3-1.7B-ONNX` / `Qwen3.5-0.8B` | 1.7B: >1 GB, za ciężki dla telefonów. 0.8B: nowszy, do porównania w promptfoo jako kandydat B2. |
| WebLLM (MLC) | Tylko WebGPU, brak ścieżki CPU dla słabszych telefonów. |
| Weryfikacja zdanie po zdaniu | Zawodne wyrównanie zdań źródła i przekładu; więcej wywołań modelu. |
| `promptfoo` w `devDependencies` | Setki pakietów przechodnich w każdym `npm ci` w CI dla narzędzia uruchamianego ręcznie. |

## Powiązane

- Issue #356, ADR-0059, ADR-0005 (offline-first), ADR-0006 (testy).
- https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX
- https://localmode.dev/blog/compare/wllama-vs-transformers-js
- https://tensorust.com/articles/run-llm-in-browser-webgpu/
