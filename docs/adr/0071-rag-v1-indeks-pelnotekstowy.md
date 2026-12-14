# ADR-0071: RAG v1 — indeks pełnotekstowy Orama bez embeddingów

- **Status:** Zatwierdzony
- **Data:** 2026-12-06
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) pkt 4, issue #358, `apps/web/src/features/assistant/`

## Kontekst

ADR-0064 pkt 4 przyjął lokalny RAG z wyszukiwaniem **hybrydowym**: Orama + embeddingi
`Xenova/multilingual-e5-small` liczone w Web Workerze. Podczas realizacji części 5 okazało się, że:

- embeddingi to druga paczka modelu (~120 MB) pobierana przy pierwszym imporcie dokumentu,
  niezależnie od modelu rozmowy i OCR;
- potrzebny jest nowy kanał w workerze, kolejka i wersjonowanie dwóch modeli naraz na telefonach,
  gdzie pamięć jest już zajęta przez Qwen3 i OCR;
- testy i E2E nie mogą pobierać wag w CI, więc wyszukiwanie wektorowe byłoby w praktyce
  nieprzetestowane poza ręcznym pomiarem.

Kryterium akceptacji #358 pkt 4 wymaga odpowiedzi z cytatem fragmentu i nazwą dokumentu,
nie wskazuje metody wyszukiwania. Pełnotekstowy indeks Orama (BM25, tolerancja 1) wystarcza
dla dokumentów pielgrzymkowych: planów, notatek i rozkładów.

## Decyzja

Część 5 wdrażamy w wersji **pełnotekstowej**:

1. Orama 3.1.18 z jednym indeksem `{ documentId, documentName, text }`; fragmenty ~800 znaków
   z zakładką 100, cięcie na granicy akapitu lub zdania.
2. Indeks trzymamy w pamięci i odtwarzamy z IndexedDB (`ordynariat-assistant`, magazyn `documents`)
   po starcie. Import i usunięcie dokumentu przebudowują indeks — dokumentów jest mało.
3. Przed wysłaniem pytania do modelu trafia maks. 4 pasujące fragmenty w prompcie systemowym,
   z nazwą dokumentu przy każdym. To samo źródło zasila narzędzie `search_documents`.
4. PDF-y z warstwą tekstową czytamy w przeglądarce (`liteparse-wasm`, bez OCR). Skany bez tekstu
   kończą się komunikatem zamiast pustego dokumentu.
5. Embeddingi i wyszukiwanie wektorowe **odkładamy** do osobnej decyzji po pomiarze trafności
   na polskich dokumentach i po ustaleniu budżetu pamięci na telefonie. Do tego czasu ADR-0064
   pkt 4 w zakresie embeddingów uznajemy za odroczony, nie odrzucony.

## Konsekwencje

### Pozytywne

- Brak drugiego pobrania modelu; import dokumentu działa od razu i offline.
- Deterministyczne testy: chunking, indeks i format kontekstu działają bez wag.
- Mniejszy chunk asystenta i prostszy worker.

### Negatywne / koszty

- Synonimy i odmiana („msza” vs „mszy”) nie są dopasowywane tak dobrze jak przy embeddingach;
  częściowo łagodzi je tolerancja edycyjna Oramy. Przy dokumentach, gdzie to boli, wracamy
  do ADR-0064 pkt 4.
- Zapytanie musi dzielić słowa z dokumentem; model nie znajdzie fragmentu po samym sensie.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Embeddingi e5-small od razu | Drugie ~120 MB, nowy kanał workera, nietestowalne w CI na tym etapie. |
| Własny scoring pełnotekstowy | Orama już jest w decyzji, ma 0 zależności i testowalne API. |
| Indeks po stronie PocketBase | Sprzeczne z „dokumenty zostają na urządzeniu” (ADR-0064 pkt 4). |

## Powiązane

- Issue #358, [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md)
- https://docs.orama.com/
