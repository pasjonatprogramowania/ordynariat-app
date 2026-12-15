# ADR-0077: Narzędzia asystenta na urządzeniu i karty wyników

- **Status:** Zatwierdzony. Częściowo zastąpiony przez ADR-0096 (pkt 9: narzędzia sieciowe w trybie lokalnym)
- **Data:** 2026-12-08
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) pkt 3, [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0071](0071-rag-v1-indeks-pelnotekstowy.md), issue #438, `apps/web/src/features/assistant/`

## Kontekst

Asystent (`/asystent`) ma dwa narzędzia: `web_search` przez proxy (#429) i `search_documents` na lokalnym RAG (#387). Odpowiedź to tekst w dymku. Pielgrzym pyta „gdzie najbliższa toaleta”, „co jest dziś w planie” albo „gdzie są msze”, a asystent nie widzi danych aplikacji.

Issue #438 obejmuje pogodę, trasę, geokodowanie, załączniki, MCP i zmianę historii na adapter `ChatStorage`. Ten ADR wybiera pierwszy krok: narzędzia, które korzystają z danych już zsynchronizowanych w aplikacji (działają offline) i karty w odpowiedzi. Nie wymagają nowych endpointów API.

Ograniczenia:
- użycie w terenie bez zasięgu (AGENTS §1): narzędzia lokalne muszą działać bez sieci;
- użytkownicy nietechniczni: karta z nazwą, odległością albo godziną, a nie surowy JSON;
- prywatność (AGENTS §5, issue #438): współrzędne i dane osobowe pielgrzyma nie trafiają do promptu ani do dostawcy modelu.

## Decyzja

Przyjmujemy:

1. **Narzędzia lokalne** (dane z cache aplikacji, bez żądań sieciowych):
   - `find_nearby_points({ category?, limit? })`: opublikowane punkty mapy z `library.mapPoints`, sortowane po odległości od urządzenia (wzór haversine). Model dostaje nazwę, kategorię i odległość w metrach, zaokrągloną do 10 m. Współrzędnych nie dostaje.
   - `today_plan()`: dzień planu z dzisiejszą datą oraz najbliższe wydarzenie (`startsAt` nie wcześniejsze niż teraz). Model dostaje tytuł dnia, godzinę, nazwę miejsca.
   - `open_page({ page })`: `page` z zamkniętej listy (np. `plan`, `mapa`, `modlitwy`, `spiewnik`, `kontakt`, `aktualnosci`, `dokumenty`). Zwraca ścieżkę wewnętrzną. Nawigację wykonuje dopiero przycisk na karcie, nie narzędzie.
   - Argumenty od modelu są nieufne: `parseNearbyArgs` i `parseOpenPageArgs` (zod, `@ordynariat/shared`) pomijają pole o złym typie, zamiast psuć całe wywołanie.
2. **Pozycja urządzenia** wyłącznie przez `navigator.geolocation`, wewnątrz `find_nearby_points`. Osobnego narzędzia `get_location` nie dodajemy: wywołanie narzędzia i jego argumenty trafiają do historii rozmowy i do dostawcy modelu, więc współrzędne nie mogą pojawić się w argumentach. Zgodę daje systemowy monit przeglądarki. Pozycja jest ważna 2 minuty i trzymana w pamięci modułu, nie w IndexedDB. Wyniki narzędzi na urządzeniu (także odległości) nie trafiają do zapisanej historii: zostaje tylko tekst odpowiedzi (`withoutDeviceResults` w `storage.ts`).
3. **Przepływy danych:**
   - lokalnie: punkty, plan, lista zakładek (nic nie opuszcza urządzenia);
   - urządzenie → dostawca modelu: brak, bo narzędzia na urządzeniu działają tylko w trybie lokalnym (pkt 9); współrzędne nigdy;
   - przez proxy PocketBase: `web_search` bez zmian. Pogoda, trasa i geokodowanie są odroczone do osobnego ADR (licencje Open-Meteo, OSRM, Nominatim).
4. **Brak pozycji:** `find_nearby_points` zwraca `{ error }`. Po odmowie zgody (kod 1) to komunikat „Brak zgody na lokalizację”. Przy timeoutcie, braku sygnału albo braku `navigator.geolocation` (kody 2–3) to „Nie udało się ustalić pozycji.”. Asystent odpowiada dalej, a model może użyć `today_plan` albo `open_page`.
5. **Potwierdzenia:** żadne narzędzie z tego ADR nie zapisuje danych. Narzędzia zapisujące (dodanie do planu, zapis punktu) wymagają osobnego ADR i działają w stanie `pending` do potwierdzenia przez człowieka (`addToolResult` w vue-llm), bez `execute`.
6. **Karty:** `AssistantDeviceToolCard.vue` renderuje wyniki trzech narzędzi lokalnych: w stanach `streaming`, `pending` i `running` bez błędu pokazuje etykietę „Sprawdzam na urządzeniu…”, w stanie `result` dane, a przy błędzie komunikat `error`. Treść z danych jest pokazywana jako tekst (interpolacja Vue, bez `v-html`). `AssistantMessages.vue` wybiera kartę po `DEVICE_TOOL_NAMES`; `web_search` i `search_documents` dalej pokazuje `AssistantToolCall.vue`.
7. **Bez nowych zależności.** vue-llm (ADR-0066) już jest w projekcie. Nie instalujemy shadcn ani Tailwind (ADR-0015, ADR-0066). Historia nadal w IndexedDB (ADR-0064); migracja do adaptera `ChatStorage` odroczona.
8. **MCP poza zakresem.** Serwery z kluczem albo stdio działają tylko po stronie serwera. W przeglądarce tylko publiczne serwery bez sekretów, z CORS. Wymaga osobnego ADR.
9. **Zakres narzędzi wg trybu.** Tryb lokalny: `search_documents` (lokalny indeks Orama, bez sieci), `find_nearby_points`, `today_plan`, `open_page`. Bez `web_search`, bo zapytanie opuściłoby telefon (ADR-0064). Tryb z OpenRouterem: `web_search` i `search_documents`, bez narzędzi na urządzeniu, bo odległości od punktów ujawniłyby dostawcy w chmurze przybliżone miejsce pielgrzyma. Zestaw wybiera `assistantTools(local)` w `tools.ts`. Model może wywołać tylko narzędzie z tej listy. Inne wywołanie kończy odpowiedź błędem `RUNTIME_ERROR`, bo nie miałoby wykonawcy.

## Konsekwencje

### Pozytywne
- Pielgrzym dostaje odpowiedź z danymi aplikacji (najbliższy punkt, dzisiejszy plan) także bez zasięgu.
- Współrzędne zostają na urządzeniu.
- Model lokalny nie dostaje `web_search`, więc zapytanie nie może opuścić telefonu.
- Testy jednostkowe nie potrzebują sieci ani kluczy. Test E2E z mockowanym modelem nie wchodzi w ten krok.

### Negatywne / koszty
- W trybie z OpenRouterem asystent nie odpowie o punktach w pobliżu ani o dzisiejszym planie. To świadome ograniczenie: przekazanie danych o położeniu dostawcy wymagałoby osobnej zgody i ADR.
- Pozycja w pamięci modułu nie jest widoczna w store. Upraszcza to kod, ale oznacza, że ponowne pobranie po 2 minutach wymaga kolejnego monitu przeglądarki, jeśli zgoda nie jest zapamiętana.
- `find_nearby_points` i `today_plan` czytają store, który ładuje się przy wejściu w pielgrzymkę. Gdy store jest pusty, narzędzia zwracają komunikat („Brak punktów na mapie.”, „Na dziś nie ma dnia w planie.”). Fallback do cache repozytorium jest odroczony: wymaga zmiany `library.ts`, osobne zadanie w #438.
- Karty wyników narzędzi na urządzeniu znikają po przeładowaniu strony, bo do historii trafia tylko tekst odpowiedzi (pkt 2).

### Neutralne
- `open_page` nie przenosi użytkownika sam. Przycisk na karcie zmienia widok i zachowuje rozmowę.
- Kategorie punktów są wolnym tekstem (`MapPoint.category`, ADR-0037). Narzędzie porównuje je bez wielkości liter.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobne narzędzie `get_location` zwracające współrzędne | Współrzędne trafiałyby do wyniku, a potem do historii i do dostawcy modelu. |
| Współrzędne jako argument `find_nearby_points` | Model wpisuje je sam, więc trafiają do promptu i do historii. |
| `open_page` nawiguje od razu | Zmiana widoku w trakcie strumienia gubi odpowiedź; użytkownik traci kontrolę. |
| Pogoda, trasa i geokodowanie w tym samym PR | Wymagają endpointów proxy w `apps/api` i przeglądu licencji. Zwiększa to zakres ponad jedną sesję. |
| Komponenty `Chat` z shadcn-vue | Stos projektu to Quasar (ADR-0015); shadcn wymagałby Tailwind. |

## Powiązane

- Issues: #438 (ten ADR obejmuje pierwszy krok; pogoda, trasa, geokodowanie, załączniki, MCP i adapter `ChatStorage` zostają w #438)
- Dokumentacja: [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0071](0071-rag-v1-indeks-pelnotekstowy.md), `apps/web/src/features/assistant/tools.ts`
