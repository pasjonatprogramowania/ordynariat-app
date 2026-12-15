# ADR-0064: Asystent AI — model lokalny w przeglądarce, OpenRouter, wyszukiwanie DuckDuckGo i lokalny RAG

- **Status:** Zatwierdzony. Częściowo zastąpiony przez ADR-0096 (pkt 6: narzędzia sieciowe w trybie lokalnym)
- **Data:** 2026-12-05
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue #358, [ADR-0015](0015-quasar-zamiast-vuetify.md), [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0061](0061-weryfikator-tlumaczen-maly-model.md), `apps/web/src/features/assistant/`, `apps/web/src/features/translator/localTranslator.worker.ts`, `apps/api/hooks/`, `infra/caddy/Caddyfile`

## Kontekst

Pielgrzym i organizator nie mają w aplikacji miejsca, w którym zadadzą pytanie o własne materiały
(PDF-y, notatki, zdjęcia dokumentów) albo o bieżące informacje (pogoda, utrudnienia, godziny otwarcia).

Wymagania (issue #358):
- domyślnie model **lokalny w przeglądarce**: nic nie wychodzi z urządzenia, działa offline po pobraniu;
- opcjonalnie model zewnętrzny przez **OpenRouter** z kluczem użytkownika, dopiero po zgodzie;
- narzędzia: wyszukiwanie w sieci (DuckDuckGo) i w dokumentach użytkownika (RAG);
- budżet z `AGENTS.md` § 8.4 bez zmian: initial JS < 250 kB gzip, LCP < 2,5 s;
- styl tylko z Quasara (ADR-0015), tokeny zamiast heksów (`AGENTS.md` § 8.3), cele dotykowe 44×44;
- licencje z allowlisty (`MIT`, `Apache-2.0`, `BSD`, `ISC`);
- przed pierwszym użyciem modelu lokalnego użytkownik widzi, że model trzeba pobrać (rozmiar),
  działa lokalnie na telefonie i może być wolny.

## Decyzja

Przyjmujemy **`vue-llm` 1.11.0** (MIT, 0 zależności) w trybie **bez komponentów UI**: z paczki bierzemy
tylko `useChat` (stan rozmowy, strumieniowanie, narzędzia, przerwanie) i `createOpenAI` z `vue-llm/providers`.
Interfejs asystenta budujemy z komponentów Quasara i wzorców czatu pielgrzymki.

1. **UI: wariant B (composables + Quasar).** Gotowy czat `vue-llm` instalowany przez shadcn-vue wnosi
   Tailwind CSS i reka-ui, czyli drugi system stylów obok Quasara (sprzeczne z ADR-0015) oraz dodatkowy CSS
   w bundlu. Zmienione przez [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md): `StreamMarkdown` i `MessageParts` z `vue-llm/components` mają pierwszeństwo nad Quasarem przy treści LLM; `vue-llm/style.css` nadal nie jest importowany. Widok `/asystent` jest ładowany
   leniwie, a cały kod asystenta trafia do osobnych chunków.
2. **Dostawcy (`LLMProvider`):**
   - **lokalny (domyślny):** własny provider nad Web Workerem transformers.js. Model
     `onnx-community/Qwen3-0.6B-ONNX` jest **ten sam co weryfikator tłumaczeń** (ADR-0061): ten sam
     identyfikator, ten sam `transformers-cache`, te same warianty (`webgpu` + `q4f16` przy `shader-f16`,
     inaczej `wasm` + `q8`). Wagi nie są pobierane drugi raz. Narzędzia przez szablon czatu Qwen3
     (`tools`); wywołanie narzędzia parsujemy z bloku `<tool_call>` przez zod. Myślenie wyłączone
     (`enable_thinking: false`). Jeden duży model w pamięci naraz (zasada z ADR-0061 pkt 5);
     model zwalniany po 5 minutach bezczynności i przy przełączeniu na OpenRouter.
   - **OpenRouter (opcjonalny):** `createOpenAI({ baseURL: 'https://openrouter.ai/api/v1/chat/completions', apiKey })`
     (`vue-llm` traktuje `baseURL` jako pełny adres żądania, nie dokleja `/chat/completions`).
     Domyślnie wyłączony. Włączenie wymaga zgody na ekranie z ostrzeżeniem, że treść rozmowy (także
     fragmenty dokumentów zwrócone przez narzędzia) trafia do OpenRoutera i wybranego modelu.
     Klucz i zgoda (z wersją tekstu) leżą **tylko w `localStorage` urządzenia**: nie trafiają do
     PocketBase, logów, telemetrii ani kolejki offline. Wyłączenie trybu wraca do modelu lokalnego.
     CSP `connect-src` dostaje `https://openrouter.ai`.
3. **Narzędzie `web_search`:** endpoint `GET /api/ordynariat/assistant/search?q=` w hooku PocketBase
   (`$http.send`, timeout 3 s). Host docelowy jest stały (`html.duckduckgo.com`); użytkownik podaje tylko
   zapytanie, więc endpoint nie jest otwartym proxy (bez SSRF). Wymagane zalogowanie, limit 20 zapytań na
   użytkownika na godzinę, pamięć podręczna 10 minut, zapytanie ≤ 200 znaków. Odpowiedź: maks. 5 wyników
   `{ title, url, snippet }`, tylko adresy `http`/`https`; inne są odrzucane. DuckDuckGo widzi adres
   serwera, nie użytkownika. Zapytania nie są zapisywane w bazie ani w logach.
4. **Lokalny RAG:** **`@orama/orama` 3.1.18** (Apache-2.0, 0 zależności): wyszukiwanie hybrydowe
   (pełnotekstowe + wektorowe). Embeddingi `Xenova/multilingual-e5-small` (MIT, obsługuje polski,
   transformers.js) liczone w Web Workerze. Tekst z PDF i obrazów przez istniejący pipeline liteparse/OCR
   (ADR-0059), bez nowych paczek. Fragmenty ~800 znaków z zakładką 100. Indeks zapisywany przez
   `save`/`load` z Orama do IndexedDB (`ordynariat-assistant`). Narzędzie `search_documents` zwraca
   fragmenty z nazwą dokumentu, a odpowiedź cytuje fragment. Usunięcie dokumentu usuwa jego fragmenty.
5. **Historia rozmów:** własny `ChatStorage` nad IndexedDB (`ordynariat-assistant`), bez nowej zależności.
   Historia i indeks są lokalne; wylogowanie je czyści (jak cache czatu).
6. **Komunikat o modelu lokalnym:** przy wyborze trybu lokalnego, przed pobraniem, w pustym stanie
   rozmowy i przy imporcie dokumentów UI podaje rozmiar pobrania w MB, że model działa lokalnie na
   telefonie (nic nie wychodzi z urządzenia) i że może być wolny. Telefon bez WebGPU używa WASM;
   gdy żaden wariant się nie załaduje, UI pokazuje jasny komunikat i propozycję OpenRoutera.
7. **Wdrożenie w częściach (osobne PR-y, każdy z testami; części 1 i 2 w jednym PR):**
   1. ten ADR;
   2. widok asystenta + OpenRouter (zgoda, klucz, strumieniowanie, Stop, historia w IndexedDB, CSP);
   3. dostawca lokalny nad wspólnym workerem + komunikat o modelu;
   4. `web_search` (hook z limitem, timeoutem i testem reguł) + narzędzie w czacie;
   5. lokalny RAG (import, embeddingi, Orama, `search_documents`, cytaty) + załączniki w rozmowie.

## Konsekwencje

### Pozytywne
- Jedna mała zależność do stanu rozmowy i narzędzi (`vue-llm`, 0 zależności przechodnich) zamiast własnej
  implementacji strumieniowania SSE, pętli narzędzi i przerywania.
- Wspólny model i cache z weryfikatorem: brak drugiego pobrania ~0,6 GB.
- Domyślnie nic nie wychodzi z urządzenia; OpenRouter i wyszukiwanie w sieci są jawne i opcjonalne.
- Spójny wygląd z resztą aplikacji (Quasar, tryb ciemny, 44×44), bez nowego CSS.

### Negatywne / koszty
- Qwen3-0.6B słabo trzyma się schematu narzędzi; odpowiedzi lokalne będą krótsze i mniej trafne niż
  przez OpenRouter. Mocniejszy Qwen3-1.7B (~1,1 GB, tylko WebGPU) wymaga osobnej decyzji po pomiarach.
- Druga paczka modelu (embeddingi e5-small) do pobrania przy pierwszym imporcie dokumentu.
- Endpoint `web_search` obciąża serwer i zależy od formatu HTML DuckDuckGo (brak oficjalnego API);
  zmiana formatu psuje parser — test hooka na zapisanej próbce, błąd kończy się pustą listą i komunikatem.
- `vue-llm` to młoda paczka; gdy przestanie być utrzymywana, `useChat` zastępujemy własnym kodem
  za tym samym interfejsem (`LLMProvider` zostaje nasz).

### Neutralne
- `@mlc-ai/web-llm` (opcjonalny peer `vue-llm`) nie jest instalowany.
- Rejestr RODO (`docs/architecture/rodo.md`) dostaje wpis o OpenRouterze (przekazanie na wniosek
  użytkownika, z jego kluczem) i o zapytaniach `web_search` (nie są przechowywane).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Gotowy czat `vue-llm` (shadcn-vue, Tailwind, reka-ui) | Drugi system stylów obok Quasara (ADR-0015), dodatkowy CSS w bundlu, niespójny tryb ciemny i tokeny. |
| Własny `useChat` bez `vue-llm` | Strumieniowanie SSE OpenAI, pętla narzędzi, przerywanie i zapis historii to kilkaset linii do utrzymania; `vue-llm` daje je bez zależności przechodnich. |
| `createWebLLM` (`@mlc-ai/web-llm`) | Wagi w formacie MLC (nie współdzielą cache z Qwen3 ONNX), tylko WebGPU (telefony bez WebGPU odpadają), 14 MB i 6 zależności. |
| `mem0ai` jako pamięć/RAG | Wymaga SDK OpenAI i serwerowego magazynu wektorów, 4,1 MB; sprzeczne z „lokalnie, offline”. |
| `granite-docling-258M-ONNX` do PDF | Karta modelu podaje tylko angielski; liteparse już działa. Wrócimy przy pomiarach na polskich PDF-ach. |
| Wywołania DuckDuckGo z przeglądarki | Brak CORS w endpointcie HTML i ujawnienie adresu IP użytkownika. |

## Powiązane

- Issue #358, ADR-0015 (Quasar), ADR-0059 (tłumacz ONNX), ADR-0061 (Qwen3 jako weryfikator), [ADR-0005](0005-pwa-offline-first.md) (offline-first).
- https://vue-llm.js.org/ (API `useChat`, `LLMProvider`, `ChatStorage`)
- https://docs.orama.com/
- https://openrouter.ai/docs/api-reference/overview
- https://huggingface.co/Xenova/multilingual-e5-small
