# ADR-0096: Asystent — pogoda, trasa i geokodowanie przez zewnętrzne usługi

- **Status:** Zaakceptowany (2026-12-15)
- **Data:** 2026-12-15
- **Decydenci:** właściciel produktu (decyzja z 2026-12-15, wymagana zgoda na zewnętrzne API, AGENTS.md § 5)
- **Dotyczy:** issue #438, [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0066](0066-vue-llm-ponad-quasar-w-komunikacji-z-llm.md), [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md), `apps/api/hooks/assistantSearch.pb.js`, `apps/web/src/features/assistant/`

## Kontekst

ADR-0077 dał asystentowi narzędzia na danych z urządzenia: najbliższe punkty mapy, dzisiejszy plan i otwarcie strony aplikacji. Działają offline i nic nie wysyłają. Issue #438 prosi też o **pogodę**, **trasę** i **geokodowanie** (nazwa miejsca → współrzędne). Tych danych aplikacja nie ma. Potrzebna jest zewnętrzna usługa, a więc przesłanie jej położenia albo nazwy miejsca.

AGENTS.md § 5 wymaga zgody właściciela na zewnętrzne API. Ten ADR opisuje przepływy danych, licencje i limity; decyzją właściciela produktu z 2026-12-15 obowiązuje wariant B: tryb lokalny asystenta może korzystać z sieci dla narzędzi pogoda i geokodowanie.

Ograniczenia:

- użycie w terenie, często bez zasięgu: pogoda i trasa działają tylko online i nie mogą blokować odpowiedzi;
- prywatność: współrzędne pielgrzyma nie trafiają do dostawcy modelu (ADR-0077 pkt 2) ani bez potrzeby do usług zewnętrznych;
- każde żądanie HTTP ma timeout 3 s i obsługę błędu (AGENTS.md § 8.4);
- usługi publiczne mają zasady użycia: limity, atrybucję, czasem zakaz użycia produkcyjnego.

## Decyzja

Przyjmujemy:

1. **Pogoda (`weather`) przez proxy API do Open-Meteo.**
   - Endpoint `GET /api/ordynariat/assistant/weather` w PocketBase, wzorem `assistantSearch.pb.js`: stały host docelowy (bez SSRF), tylko dla zalogowanych, limit zapytań na użytkownika, cache 30 min, timeout 3 s, bez zapisu zapytań w bazie i logach.
   - **Domyślnie miejsce z planu:** współrzędne miejsca dzisiejszego wydarzenia albo punktu mapy, które są danymi pielgrzymki, a nie danymi osobowymi.
   - **Pozycja telefonu po zgodzie (decyzja z 2026-12-15):** osobna zgoda w ustawieniach asystenta („Pogoda dla mojej okolicy”), domyślnie wyłączona, odwołalna w ustawieniach asystenta. Współrzędne zaokrąglone na urządzeniu do 2 miejsc po przecinku (ok. 1 km) przed wysłaniem do Open-Meteo przez proxy API.
   - Proxy API nie loguje współrzędnych ani IP w powiązaniu z kontem; dostawca widzi adres serwera aplikacji, nie adres IP pielgrzyma.
   - Karta „pogoda” w stanach `streaming` / `pending` / `running` / `result` / `error`, tekst bez `v-html` (jak `AssistantDeviceToolCard.vue`).
2. **Trasa (`route`) bez publicznego serwera OSRM.**
   - Publiczny serwer demonstracyjny OSRM nie jest przeznaczony do ruchu produkcyjnego, więc go nie używamy.
   - Krok 1 (bez wysyłania danych przez narzędzie): odległość w linii prostej i kierunek do wybranego punktu mapy, liczone na urządzeniu, oraz przycisk „Otwórz w aplikacji map” (`geo:` / link do mapy). Dane opuszczają telefon dopiero po kliknięciu przez pielgrzyma, do wybranej przez niego aplikacji. Krok 1 jest dostępny tylko w trybie lokalnym; w trybie chmurowym (OpenRouter / Cloudflare) wynik z pozycją nie jest przekazywany dostawcy AI (ADR-0077 pkt 9 nadal obowiązuje dla trybu chmurowego).
   - Krok 2 (opcjonalnie): własna instancja routingu (OSRM albo Valhalla) w infrastrukturze projektu. Wymaga osobnego ADR (koszt serwera, dane OSM, aktualizacje).
3. **Geokodowanie (`geocode`) odroczone.** Nazwy miejsc rozwiązujemy najpierw lokalnie, po nazwach punktów mapy i miejsc z planu. Nominatim (OSM) tylko przez proxy, z własnym `User-Agent`, limitem 1 zapytania na sekundę dla całej aplikacji, cache i atrybucją OSM. Wdrożenie po decyzji właściciela i przeglądzie zasad użycia.
4. **Zakres trybów.** W trybie lokalnym narzędzia sieciowe (`weather`, `geocode`) działają tylko online i tylko po jednorazowej zgodzie użytkownika w ustawieniach asystenta (domyślnie wyłączone); przy braku sieci zwracają komunikat, nie błąd. W trybie OpenRouter / Cloudflare model dostaje wynik (temperatura, opad, wiatr), nigdy współrzędne.
5. **Bez nowych zależności w `apps/web`.** Proxy w hookach PocketBase, klient w `packages/api-client`, karty w Quasarze.

## Relacja do wcześniejszych decyzji

Decyzją właściciela produktu z 2026-12-15 ADR-0096 zastępuje [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md) pkt 9 w zakresie narzędzi sieciowych w trybie lokalnym (pogoda i geokodowanie): tryb lokalny może korzystać z sieci dla tych dwóch narzędzi. Reszta ADR-0077 oraz [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) obowiązuje. ADR-0077 pkt 9 nadal obowiązuje dla trybu chmurowego: `web_search` i `search_documents` działają w trybie chmurowym, a narzędzia na urządzeniu i krok 1 trasy nie są w nim dostępne.

W ADR-0064 zastąpiony zostaje zapis pkt 6 („nic nie wychodzi z urządzenia” przy modelu lokalnym) w zakresie pogody i geokodowania; reszta ADR-0064 obowiązuje.

### Dane opuszczające telefon w trybie lokalnym

- **Pogoda:** współrzędne zaokrąglone na urządzeniu do 2 miejsc po przecinku (ok. 1 km) wysyłane do wskazanego dostawcy pogody (Open-Meteo) przez proxy API.
- **Geokodowanie:** nazwa miejsca / zapytanie tekstowe wysyłane do dostawcy geokodowania (Nominatim) przez proxy API, po decyzji o wdrożeniu.
- **Czego nie wysyłamy:** identyfikatora użytkownika ani treści rozmowy.
- **Zgoda i brak sieci (AGENTS.md § 5):** narzędzia sieciowe działają tylko po jednorazowej zgodzie użytkownika w ustawieniach asystenta (domyślnie wyłączone); przy braku sieci zwracają komunikat, nie błąd.

## Decyzje do podjęcia przez właściciela

| Pytanie | Opcje | Rekomendacja / decyzja |
| --- | --- | --- |
| Czy wolno wysyłać współrzędne miejsca z planu do Open-Meteo przez proxy? | tak / nie | tak (dane pielgrzymki, nie osobowe) |
| Czy wolno, po zgodzie pielgrzyma, wysyłać jego zaokrągloną pozycję? | tak / nie / tylko miejsce z planu | **Rozstrzygnięte (2026-12-15): tak** — po jednorazowej zgodzie pielgrzyma jego pozycja zaokrąglona na urządzeniu do ok. 1 km (2 miejsca po przecinku) jest wysyłana do Open-Meteo przez proxy API; zgoda osobna, domyślnie wyłączona, odwołalna w ustawieniach asystenta; proxy API nie loguje współrzędnych ani IP w powiązaniu z kontem |
| Licencja Open-Meteo: darmowy plan jest niekomercyjny, dane CC BY 4.0 z atrybucją | darmowy plan / plan płatny / inny dostawca (np. IMGW) | potwierdzić status niekomercyjny Ordynariatu |
| Trasa | tylko krok 1 / własny serwer routingu | krok 1 |
| Geokodowanie | odroczyć / Nominatim przez proxy | odroczyć |

## Konsekwencje

### Pozytywne

- Pielgrzym dostaje pogodę dla miejsca z planu bez ujawniania własnego położenia.
- Trasa w kroku 1 działa offline i nie wymaga usługi zewnętrznej.
- Wszystkie żądania zewnętrzne idą przez jeden punkt (proxy) z limitami, cache i timeoutem.

### Negatywne / koszty

- Obietnica „tryb lokalny = nic nie opuszcza telefonu” przestaje być prawdziwa dla pogody i geokodowania. Do wykonania (poza tym ADR): zaktualizować tekst w UI i ustawieniach asystenta (ekran zgody, opis trybu lokalnego) oraz dokumentację prywatności (m.in. `docs/architecture/rodo.md`).
- Nowa zależność od usługi zewnętrznej (Open-Meteo): dostępność, zmiany API, warunki licencji.
- Zaokrąglona pozycja pielgrzyma (po zgodzie) trafia do Open-Meteo; rejestr czynności przetwarzania (`docs/architecture/rodo.md`) zawiera pozycję „Pogoda w asystencie”.
- Krok 1 trasy nie zna ścieżek ani przeszkód: odległość w linii prostej bywa myląca w mieście.

### Neutralne

- MCP, załączniki i adapter historii `ChatStorage` pozostają poza tym ADR (ADR-0077 pkt 7 i 8).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zapytania z przeglądarki prosto do Open-Meteo | Dostawca widzi IP pielgrzyma; brak wspólnego limitu i cache. |
| Publiczny serwer demonstracyjny OSRM | Zasady użycia wykluczają ruch produkcyjny; brak gwarancji dostępności. |
| Pozycja telefonu domyślnie dla pogody | Niepotrzebne ujawnienie położenia; miejsce z planu wystarcza w większości pytań. |
| Prognoza zapisana w danych pielgrzymki przez organizatora | Ręczna praca i szybko nieaktualne dane. |

## Powiązane

- Issues: #438
- Dokumentacja: [ADR-0077](0077-asystent-narzedzia-na-urzadzeniu-i-karty.md), [`docs/architecture/rodo.md`](../architecture/rodo.md)
