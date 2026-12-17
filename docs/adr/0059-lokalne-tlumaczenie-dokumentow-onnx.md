# ADR-0059: Lokalne tłumaczenie dokumentów i zdjęć w przeglądarce (ONNX OCR + MT offline)

- **Status:** Zastąpiony przez ADR-0105
- **Data:** 2026-12-03
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** `apps/web/src/views/TranslatorView.vue`, `apps/web/src/composables/useLocalTranslator.ts`, `apps/web/src/features/translator/localTranslator.worker.ts`, `scripts/csp.mjs`, `infra/caddy/Caddyfile`, [ADR-0005](0005-pwa-offline-first.md), [ADR-0008](0008-wielojezycznosc.md), [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md)

## Kontekst

Podczas międzynarodowych pielgrzymek (m.in. Lourdes we Francji) pielgrzymi i opiekunowie
spotykają się z dokumentami, ogłoszeniami, ulotkami i tablicami w języku francuskim oraz
innych językach obcych — często w terenie bez zasięgu internetu lub w drogim roamingu.

Wymagania i ograniczenia:
- **100% lokalnie i bez zewnętrznych API tłumaczących (RODO, `AGENTS.md § 5`):** treść
  zdjęć i dokumentów użytkownika nigdy nie opuszcza urządzenia.
- **Tryb offline-first (`AGENTS.md § 8.4`, ADR-0005):** po jednorazowym, świadomym pobraniu
  modeli (np. na Wi-Fi przed wyjazdem) OCR i tłumaczenie muszą działać całkowicie bez sieci.
- **Zakaz automatycznego pobierania przy starcie aplikacji:** aplikacja nie może pobierać
  setek megabajtów wag przy pierwszym wejściu ani zwiększać początkowego bundla JS
  (`initial JS < 250 kB gzip`, LCP `< 2,5 s` na 4G).
- **Modele lekkie, lokalne ONNX (≤ 1B parametrów):** obsługa wielojęzyczna ze szczególnym
  uwzględnieniem kierunku francuski → polski (`fr → pl`) oraz rozpoznawania tekstu (OCR)
  ze zdjęć i plików PDF.
- **Zgodność z polityką licencji CI (`security.yml`):** zależności produkcyjne npm na
  licencjach z allowlisty (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `OFL-1.1`).

## Decyzja

Przyjmujemy architekturę **lokalnego tłumacza w przeglądarce opartego o WebAssembly / ONNX
w wydzielonym Web Workerze**, ładowanego wyłącznie leniwie z trasy `/tlumacz` i aktywowanego
przyciskiem użytkownika:

1. **Silnik OCR (≤ 1B parametrów):** **`llamaindex/OCRia-nano-1`** (8,1M parametrów,
   wariant `latin` obejmujący znaki diakrytyczne francuskie i polskie) uruchamiany lokalnie
   przez **`@llamaindex/liteparse-wasm`** (`Apache-2.0`). Warstwa OCR jest odizolowana za
   cienkim interfejsem `OcrEngine` w Web Workerze, co pozwala na ewentualną podmianę wag.
2. **Silnik tłumaczenia wielojęzycznego (≤ 1B parametrów):** **`Xenova/m2m100_418M`**
   (418M parametrów, `facebook/m2m100_418M`, kwantyzacja ONNX `q8`, licencja **MIT**, 100
   języków bezpośrednio bez pośrednictwa angielskiego — w tym `fr → pl`, `en/de/it/es/uk → pl`
   oraz `pl → fr/en`) uruchamiany przez **`@huggingface/transformers`** (`Apache-2.0`) na
   `onnxruntime-web` (**MIT**, WebGPU z automatycznym fallbackiem na WASM CPU).
3. **Warstwa Vue 3 (`useLocalTranslator.ts`):** dedykowany kompozycyjny interfejs Vue 3
   (ergonomia inspirowana bibliotekami pokroju `vue-llm`, bez zbędnych zależności pod zdalne
   API) zarządzający stanem Web Workera, paskiem postępu pobierania, statusem cache offline
   i czyszczeniem zapisanych wag.
4. **Jawne pobieranie na żądanie i trwały zapis offline:**
   - Przy starcie aplikacji **nie jest pobierany żaden model ani chunk ONNX/WASM**.
   - Widok `/tlumacz` (dostępny także ze skrótu w `DocumentsView.vue`) udostępnia przyciski
     **„Pobierz modele offline”** (z paskiem postępu) oraz **„Usuń pobrane modele”**.
   - Pobrane pliki modeli (wagi ONNX, tokenizery i pliki słownika OCR) zapisywane są trwale
     w przeglądarkowym `Cache Storage` (dedykowany cache poza precache Workboxa), dzięki
     czemu kolejne tłumaczenia działają bez połączenia z siecią.
5. **Świadome, minimalne rozszerzenie CSP (`scripts/csp.mjs`, `infra/caddy/Caddyfile`):**
   - `script-src`: dodanie wyłącznie `'wasm-unsafe-eval'` (bezpieczna kompilacja modułów
     WebAssembly; zakaz JS `'unsafe-eval'` i `'unsafe-inline'` pozostaje w pełni utrzymany).
   - `worker-src`: `'self' blob:` (dla modułowego Web Workera i runtime WASM).
   - `connect-src`: dopisanie `https://huggingface.co https://*.hf.co` wyłącznie na potrzeby
     pobrania wag po kliknięciu przycisku przez użytkownika (zero telemetrii, zero wysyłania
     treści dokumentów).
6. **Budżet wydajnościowy:** trasa `/tlumacz`, Web Worker oraz biblioteki ONNX/WASM są
   ładowane leniwie i wyłączone z precache Workboxa, dzięki czemu początkowy pakiet JS
   aplikacji pozostaje bez zmian (`< 250 kB gzip`).

## Konsekwencje

### Pozytywne
- Pełna prywatność (RODO): żadne zdjęcie ani tekst pielgrzyma nie trafia na zewnętrzny serwer.
- Brak kosztów serwera GPU/CPU i brak dodatkowego kontenera backendowego — tłumacz działa
  nawet w trybie samolotowym po wcześniejszym pobraniu wag na Wi-Fi.
- Zależności npm (`@llamaindex/liteparse-wasm`, `@huggingface/transformers`,
  `onnxruntime-web`) mieszczą się w allowliście licencji (`Apache-2.0` / `MIT`).
- Budżet startowy PWA (`initial JS < 250 kB`) nie ulega pogorszeniu.

### Negatywne / koszty
- Pierwsze pobranie wag `m2m100_418M` (`q8`) wymaga ok. 500–600 MB transferu i miejsca na
  urządzeniu (dlatego pobieranie jest wyłącznie na wyraźne kliknięcie użytkownika).
- Wagi `llamaindex/OCRia-nano-1` objęte są licencją Open RAIL-M (bezpłatne dla zastosowań
  niekomercyjnych oraz podmiotów poniżej progu 2 mln USD przychodu/finansowania); w razie
  zmiany modelu licencyjnego w przyszłości interfejs `OcrEngine` pozwala podmienić je na
  `PP-OCRv5` (Apache-2.0).
- Na starszych telefonach z małą ilością RAM wnioskowanie `418M` na CPU WASM może trwać
  kilka–kilkanaście sekund na akapit; interfejs pokazuje wyraźny stan przetwarzania i
  umożliwia anulowanie/ponowienie.

### Neutralne
- Przykładowe zdjęcia testowe w języku francuskim (wiersze oraz historyczna pocztówka z
  1916 r. bez współczesnych danych osobowych) znajdują się w `tests/fixtures/translation-fr/`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zewnętrzne API tłumaczące (DeepL / Google Translate / OpenAI) | Wymaga sieci w terenie, generuje koszty i narusza zasadę braku zewnętrznych API na dokumentach użytkowników (RODO). |
| Backendowy worker Docker `apps/translate-worker` | Nie działa offline w terenie na telefonie pielgrzyma bez zasięgu; użytkownik wybrał jawnie wykonanie w przeglądarce z przyciskiem zapisu offline na urządzeniu. |
| `vue-llm` jako biblioteka bazowa | `vue-llm` celuje w zdalne API LLM (OpenAI/Anthropic/Ollama) i chat WebGPU, nie obsługuje lokalnych modeli ONNX Seq2Seq (`m2m100`) ani OCR (`OCRia-nano-1`). Własny kompozycyjny `useLocalTranslator.ts` daje tę samą ergonomię Vue 3 bez narzutu. |
| `facebook/nllb-200-distilled-600M` | Licencja `CC-BY-NC-4.0` (niekomercyjna) jest bardziej restrykcyjna niż `MIT` w `m2m100_418M`. |
| `Helsinki-NLP/opus-mt-fr-pl` | Ograniczony do jednej pary językowej i licencja `CC-BY-4.0`; `m2m100_418M` daje wielojęzyczność (100 języków w tym `fr → pl`) na licencji `MIT`. |

## Powiązane

- ADR: [ADR-0005](0005-pwa-offline-first.md), [ADR-0008](0008-wielojezycznosc.md), [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md)
- Dokumentacja: `docs/architecture/bezpieczenstwo.md`
