# ADR-0078: Wybór silnika LLM w przeglądarce — kryteria, stan oceny i warunki zmiany

- **Status:** Zastąpiony przez ADR-0103
- **Data:** 2026-12-08
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) pkt 2, [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md), issue #438, `apps/web/src/features/assistant/localProvider.ts`, `apps/web/src/features/assistant/useLocalAssistantModel.ts`

## Kontekst

Asystent działa lokalnie w przeglądarce (ADR-0064 pkt 2). Obecny stos:

- `@huggingface/transformers` 4.3.2 i `onnxruntime-web` (`apps/web/package.json`),
- model Qwen3 w Web Workerze, ten sam worker co tłumacz,
- kanał `assistant-delta` / `assistant-stop` między workerem a `createLocalProvider` (`localProvider.ts`).

Issue #438 wymaga narzędzi (function calling), wymuszania ustrukturyzowanego wyjścia (JSON Schema), obsługi MCP, cache wag w przeglądarce i kart w odpowiedzi. Pojawiło się pytanie, czy istnieje biblioteka do lokalnej inferencji, która spełnia te wymagania lepiej niż obecny stos, a w szczególności: czy warto przepisać kod pod nią.

**Stan oceny na 2026-12-08:** obecny stos zweryfikowany (sekcja „Stan zweryfikowany”). Kandydaci z tabeli nie zostali sprawdzeni: brak przeglądu wersji, licencji i pomiarów. Lista pochodzi z pamięci autora i nie stanowi podstawy decyzji o zmianie.

## Stan zweryfikowany (2026-12-08)

Sprawdzono kod repo i pliki dystrybucji `@huggingface/transformers` 4.3.2 (grep po plikach, bez uruchamiania modelu):

- **Silnik i modele:** `@huggingface/transformers` 4.3.2 już działa w projekcie. Weryfikator i asystent to `onnx-community/Qwen3-0.6B-ONNX` (`VERIFIER_MODEL_ID` w `packages/shared/src/translatorVerifier.ts`), tłumacz `Xenova/m2m100_418M`, rozpoznawanie mowy `onnx-community/whisper-base`. Żeby spełnić #438, biblioteka nie musi się zmieniać.
- **Wymuszanie JSON Schema:** w dystrybucji 4.3.2 nie znaleziono `json_schema`, `jsonSchema`, `JSONSchema`, `grammar` ani „constrained generation”. Jedyne trafienie to opcja `constraints` wyszukiwania wiązką. Wywołania narzędzi walidujemy w aplikacji (`parseToolCallBlocks`, zod); błędny format kończy się `RUNTIME_ERROR`.
- **Cache wag i OPFS:** w 4.3.2 nie znaleziono OPFS. Wagi trzyma Cache API (`TRANSFORMERS_CACHE_NAME`), historię rozmowy IndexedDB.
- **GGUF:** nie znaleziono w 4.3.2; stos używa ONNX.
- **MCP:** poza zakresem ADR-0077 pkt 8.
- **Szacunek:** wywołania narzędzi na obecnym stosie to 1–2 dni robocze (krok 1 #438, `Refs #438`). Zmiana silnika bez PoC nie ma szacunku, bo pomiarów na urządzeniu nie wykonano.

## Kryteria oceny

1. **Wydajność:** obsługa WebGPU i fallbacku na CPU/WASM, kwantyzacja, zarządzanie pamięcią (VRAM/RAM), cache wag (IndexedDB/OPFS/Cache Storage), działanie w Web Workerze.
2. **Tool calling:** natywne wywoływanie narzędzi i wymuszanie JSON Schema, a nie tylko zgodność szablonu czatu.
3. **MCP:** gotowe wsparcie lub łatwe podpięcie. Zgodnie z ADR-0077 MCP pozostaje poza zakresem, więc to kryterium jest drugorzędne.
4. **Formaty:** GGUF, ONNX, MLC, ich multimodalność (obrazy, PDF) i zgodność z modelami, których używamy (Qwen3).
5. **Dojrzałość:** aktywność rozwoju, rozmiar paczki, ograniczenia przeglądarek (np. brak WebGPU na części telefonów, wymóg nagłówków COOP/COEP dla wątków WASM).

Dodatkowo: rozmiar pobrania modelu przez pielgrzyma na telefonie (dane mobilne, miejsce na dysku) oraz czas do pierwszego tokena na telefonie z średniej półki.

## Kandydaci (do weryfikacji, nie ocenieni)

| Silnik | Format | Backend | Uwagi z pamięci (do sprawdzenia) |
| --- | --- | --- | --- |
| `@huggingface/transformers` + `onnxruntime-web` (obecny) | ONNX | WebGPU, WASM | Już w projekcie. Tool calling przez szablon czatu, bez gwarancji JSON Schema. |
| WebLLM (`@mlc-ai/web-llm`) | MLC | WebGPU | Wg pamięci: function calling i JSON Schema po stronie silnika. Wymaga WebGPU, brak CPU fallbacku. |
| wllama (llama.cpp w WASM) | GGUF | CPU/WASM | Wg pamięci: brak WebGPU, wątki wymagają nagłówków COOP/COEP. |
| MediaPipe LLM Inference (Web) | `.task` | WebGPU | Wg pamięci: ograniczona lista modeli; wsparcie narzędzi do sprawdzenia. |
| Prompt API (Chrome, Gemini Nano) | wbudowany | wbudowany w przeglądarce | Wg pamięci: tylko Chrome, model nie jest pod kontrolą aplikacji, dostępność zmienna. |

## Decyzja

Przyjmujemy:

1. **Do czasu zatwierdzenia nowego ADR obowiązuje obecny stos** (Transformers.js + onnxruntime-web, Qwen3 w workerze). Ta decyzja nie wymaga zmian w kodzie.
2. **Zmiana silnika jest możliwa tylko po spełnieniu trzech warunków:**
   - przegląd źródeł z datami i wersjami dla każdego kandydata (wyszukiwanie w sieci wymaga zgody właściciela na ponowienie),
   - proof-of-concept z pomiarami na urządzeniu docelowym: czas do pierwszego tokena, tokeny na sekundę, zużycie pamięci, rozmiar pobrania, wynik na zestawie pytań z kartami i narzędziami,
   - zatwierdzony przez właściciela ADR zastępujący ten dokument (AGENTS.md §10.1).
3. **Autonomiczne przepisanie kodu jest dozwolone tylko po spełnieniu warunków z pkt 2.** Właściciel zezwolił na samodzielną decyzję o przepisaniu, jeśli alternatywa będzie wyraźnie lepsza według kryteriów. Bez udokumentowanego porównania i zatwierdzonego ADR nie zmieniamy biblioteki, bo AGENTS.md §13.1 wymaga zatrzymania, gdy ADR jest potrzebny, a go nie ma.
4. **Zakres zmiany jest ograniczony:** worker tłumacza/asystenta, `localProvider.ts`, `useLocalAssistantModel.ts` oraz ich testy. Kontrakt wiadomości z workerem (`assistant-delta`, `assistant-stop`) zostaje, dzięki czemu UI i `vue-llm` się nie zmieniają.

## Konsekwencje

### Pozytywne
- Brak ryzyka regresji przed pomiarami: obecny stos działa i ma testy (`localProvider.test.ts`, `useLocalAssistantModel.test.ts`).
- Decyzja o zmianie opiera się na danych z urządzenia, a nie na opisach z dokumentacji.

### Negatywne / koszty
- Wyszukiwanie nie zostało wykonane, więc nie wiadomo jeszcze, czy któraś alternatywa jest lepsza. Ten ADR nie rozstrzyga tego, tylko ustala procedurę.
- Tool calling działa przez szablon czatu Qwen3 i parsowanie wyjścia. Bez wymuszania JSON Schema model może zwrócić niepoprawne wywołanie; wtedy odpowiedź kończy się błędem zamiast zgadywania. Częstości błędów na modelu 0,6B nie zmierzono.

### Neutralne
- Kandydaci w tabeli są wpisami z pamięci. Wersje, licencje i dane o wydajności trzeba uzupełnić w ramach pkt 2.1.

## Rozważone alternatywy

| Alternatywa | Dlaczego nie teraz |
| --- | --- |
| Przepisanie na WebLLM od razu, na podstawie pamięci | Brak zweryfikowanych danych; WebGPU-only wyklucza część telefonów bez fallbacku. |
| Zostawienie decyzji bez ADR | Zmiana biblioteki bez ADR narusza AGENTS.md §10.1. |
| Obsługa kilku silników jednocześnie | Dwa stosy do utrzymania; YAGNI, dopóki nie ma wyniku porównania. |

## Powiązane

- Issues: #438
- Dokumentacja: [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md), `AGENTS.md` §10.1 i §13
