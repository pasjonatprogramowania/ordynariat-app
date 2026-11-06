# ADR-0013: Dostawca kafelków mapy i renderowanie mapy

- **Status:** Zatwierdzony
- **Uszczegółowienie:** § 7 (cel przycisku „Nawiguj") zastąpiony przez [ADR-0031](0031-nawigacja-natywne-aplikacje-map.md) (2026-11-06). Podkład mapy i pozostałe punkty bez zmian.
- **Data:** 2026-10-22
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/web/src/features/map`, `apps/admin/src/features/content/mapPoints`, `packages/shared/src/constants/maps.ts`, `packages/ui`, `apps/web/vite.config.ts`, `infra/caddy`
- **Realizuje:** [ADR-0004](0004-ui-framework-vuetify.md) (motyw i tokeny), [ADR-0005](0005-pwa-offline-first.md) (offline-first, budżet bundla), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (dane lokalizacyjne, zakaz transferu poza EOG)
- **Blokuje implementację:** zadania `F-17` (epik E2) i `E3-10` (epik E3)

## Kontekst

Prototyp renderuje mapę Leafletem i pobiera kafelki z publicznego serwera
OpenStreetMap: `L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', …)`
z atrybucją `&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>`
(`legacy/pielgrzym-vue/src/views/MapView.vue:76-79`). Leaflet 1.9.4 jest już
zależnością `apps/web` (`leaflet ^1.9.4`, MIT), więc **silnik renderowania nie jest
przedmiotem decyzji** — przedmiotem decyzji jest dostawca kafelków i to, co się z
tym wiąże dla użytkownika, dla RODO i dla trybu offline.

Dlaczego trzeba to rozstrzygnąć **przed** kodem:

1. **Brak decyzji w ADR-ach.** Żaden dotychczasowy ADR nie wskazuje dostawcy
   kafelków ani polityki ich użycia — a `F-17` i `E3-10` wymagają „nowego ADR-00XX:
   dostawca kafelków mapy i przetwarzanie danych lokalizacyjnych (RODO)".
2. **Transfer danych poza nasz stos.** Pobranie kafelka ujawnia dostawcy adres IP
   użytkownika i — przez współrzędne kafelka — **przybliżony obszar widzenia mapy**,
   czyli rzecz o charakterze lokalizacyjnym. AGENTS.md § 5 zakazuje wywołań do
   zewnętrznych API bez zgody użytkownika, a ADR-0010 pkt 10 zabrania transferu
   poza EOG. Trzeba to rozstrzygnąć jawnie, a nie zostawić jako nieopisany efekt
   uboczny renderowania.
3. **Polityka użytkowania dostawcy.** Serwer `tile.openstreetmap.org` jest udostępniany
   do zastosowań o niewielkim ruchu; zabronione są pobieranie hurtowe, prefetch do
   własnego cache i aplikacje offline. Nasza skala (kilka pielgrzymek, setki
   użytkowników, mapa otwierana sporadycznie) mieści się w tym profilu — ale pod
   warunkiem, że nie zaczniemy prefetchować kafelków do service workera.
4. **Offline.** ADR-0005 wymaga, żeby aplikacja działała na trasie bez zasięgu.
   Podkład mapy rastrowej **nie da się** mieć offline bez pobierania hurtowego —
   trzeba więc jawnie ustalić, co użytkownik zobaczy bez sieci.
5. **Ograniczenia infrastruktury.** Serwer ma 2 vCPU / 2 GB RAM i już prowadzi
   PocketBase, workera push i Caddy (ADR-0002). Własny serwer kafelków to osobny
   kontener, osobny pipeline aktualizacji danych i osobny ADR.

Z dziedziny bezpieczeństwa do rozstrzygnięcia pozostają trzy sprawy z audytu
prototypu: kolory markera wpisane na sztywno (`#35444c`, `#ba1a1a`, audyt poz. 13),
składanie HTML-a z danych w popupach (XSS, audyt poz. 15) i brak obsługi odmowy
uprawnień geolokalizacyjnych (audyt poz. 18).

## Decyzja

**Przyjmujemy Leaflet 1.9.4 jako silnik renderowania oraz publiczny serwer kafelków
OpenStreetMap jako dostawcę podkładu mapy, z obowiązkową atrybucją, bez pobierania
hurtowego, bez prefetchu kafelków do cache offline i z jawną informacją dla
użytkownika o przekazaniu adresu IP i przybliżonego obszaru widzenia dostawcy
kafelków.**

### 1. Silnik renderowania

Leaflet 1.9.4 (MIT) — bez WebGL, bez kanwy, z kafelkami rastrowymi. Zalety w tym
projekcie: już jest zależnością `apps/web`, nie wymaga konta ani klucza API,
działa na starszych telefonach (użytkownicy 30–70 lat, często starsze urządzenia)
i współpracuje z techniką `z-index` wymaganą przez Vuetify.

Leaflet wchodzi do bundla **wyłącznie jako chunk `vendor-leaflet` ładowany
dynamicznie na trasie `/mapa`** — `/plan` nie pobiera kodu mapy (ADR-0005 pkt 7,
zadanie `P-10` w epiku E4).

### 2. Dostawca kafelków

| Element | Decyzja |
| --- | --- |
| Dostawca | publiczny serwer OpenStreetMap: `https://tile.openstreetmap.org/{z}/{x}/{y}.png` |
| Format | raster PNG, bez klucza API, bez logowania, bez plików cookie |
| Warstwy dodatkowe | **żadne** — żadna warstwa śledząca, żaden overlay z zewnętrznej usługi |
| Pozycja adresu | stała `TILE_URL` w `packages/shared/src/constants/maps.ts` — jedyne miejsce w repozytorium, w którym występuje adres kafelka |

Obie aplikacje — pielgrzym (`F-17`) i panel organizatora (`E3-10`) — używają
**tego samego** dostawcy, bo obie czytają `TILE_URL` z `packages/shared`. Zmiana
dostawcy to jedna linia w tym pliku **plus** aktualizacja CSP (§ 8).

### 3. Polityka użycia zgodna z regulaminem dostawcy

1. **Bez pobierania hurtowego.** Nie generujemy kafelków masowo ani nie
   instalujemy pakietu kafelków razem z aplikacją.
2. **Bez prefetchu do cache offline.** Kafelki nie wchodą do `injectManifest.globPatterns`
   ani do reguł cache service workera — prefetch byłby pobraniem hurtowym.
3. **Bez proxy „na ślepo”.** Nie postawimy też proxy kafelków w API — patrz
   alternatywy i próg migracji (§ 9).
4. **Ruch jest niski z założenia.** Mapa to ekran pomocniczy, otwierany sporadycznie;
   strona planu nie ładuje kafelków.
5. **Atrybucja zawsze.** Patrz § 4 — warunek licencji, nie uprzejmość.

### 4. Atrybucja

1. `L.control.attribution` z `prefix: false` i treścią
   `© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors`
   — na **każdym** ekranie mapy, także w trybie pełnoekranowym.
2. Atrybucji **nie wolno** ukrywać ani przycinać (zakaz `display: none` w CSS
   motywu) — naruszenie warunków dostawcy.
3. Panel organizatora (`E3-10`) pokazuje tę samą atrybucję: ten sam dostawca,
   te same warunki.

### 5. Dane lokalizacyjne użytkownika

1. Geolokalizacja jest zawsze **lokalna**: `navigator.geolocation.getCurrentPosition`
   z `enableHighAccuracy: false` i `timeout: 10000`.
2. Współrzędne użytkownika **nigdy nie opuszczają urządzenia** — nie są wysyłane
   do API, nie są zapisywane w bazie, nie są częścią cache i nie trafiają do
   żadnej usługi zewnętrznej. Marker lokalizacji żyje wyłącznie w pamięci
   komponentu i znika po zamknięciu widoku.
3. Współrzędne organizatora w `CoordinatePicker` (`E3-10`) trafiają **wyłącznie
   do formularza punktu** — nie są zapisywane jako lokalizacja organizatora.
4. Trzy przypadki są obsłużone jawnie: sukces, odmowa uprawnień
   (`PERMISSION_DENIED` → czytelny komunikat po polsku), błąd/timeout. Nigdy
   „cicha nic" (audyt poz. 18).

### 6. Transfer danych do dostawcy kafelków i informacja dla użytkownika

Pobranie kafelka ujawnia dostawcy: adres IP użytkownika, przybliżony obszar
widzenia mapy (współrzędne kafelka), zdarzający się w przeglądarce User-Agent.
**Nie** ujawniamy: e-maila, imienia, identyfikatora użytkownika, historii
przeglądanych tras.

Decyzja: przyjmujemy ten transfer z trzema warunkami:

1. **Jawna informacja w UI.** Na ekranie mapy widoczna jest informacja, że podkład
   pochodzi z OpenStreetMap i że dostawca widzi adres IP oraz przybliżony obszar
   widzenia. Informacja jest częścią ekranu, nie linkiem w stopce.
2. **Brak telemetrii poza mapą.** Żadnych analityk, żadnych zewnętrznych skryptów
   i trackerów, żadnych cookies reklamowych (AGENTS.md § 5).
3. **Wpis w rejestrze czynności.** Implementacja `F-17`/`E3-10` **musi** uzupełnić
   [`docs/architecture/rodo.md`](../architecture/rodo.md) § 2 (nowy cel przetwarzania
   „Wyświetlenie podkładu mapy", osoby: użytkownicy aplikacji, dane: adres IP i
   przybliżony obszar widzenia, odbiorca: OpenStreetMap Foundation) oraz § 9.
   Fundacja OpenStreetMap ma siedzibę w Anglii i Waliach, czyli **poza EOG**;
   wpis w § 9 musi to odnotować, a decyzja o dopuszczalności transferu metadanych
   należy do administratora danych. Bez wpisu nie uruchamiamy mapy na produkcji —
   to wymóg ADR-0010 pkt 11.

### 7. Tryb offline

1. **Kafelki nie są cache'owane** (§ 3 pkt 2). Podkład rastrowy offline **nie jest
   dostępny** i **nie będzie** w przyszłości bez decyzji o własnych kafelkach.
2. Offline użytkownik nadal ma: plan dnia, trasę (polilinię), punkty, modlitwy,
   pieśni — bo to dane z cache (ADR-0005 pkt 3).
3. Gdy podkład jest niedostępny, mapa pokazuje **jawny stan**, a nie pusty ekran:
   komunikat „Podkład mapy jest niedostępny offline. Punkty i trasa są dostępne",
   a obok link „Otwórz w OpenStreetMap" — wywołanie zewnętrzne **inicjowane przez
   użytkownika** (`rel="noopener"`), czyli ten sam wzorzec, który ADR-0010 pkt 10
   dopuszcza dla kalendarza i „Nawiguj".
4. Taki sam stan komunikatu pojawia się przy braku sieci na trasie — użytkownik
   musi odróżnić „brak danych" od „brak sieci" (ADR-0005 pkt 6).

### 8. CSP i bezpieczeństwo

1. `img-src 'self' data: blob: https://*.tile.openstreetmap.org` — zgodnie z
   wymaganiem `R-06` (epik E8). Wszystkie inne originy pozostają niedozwolone;
   test regresyjny z `R-06` ma zielone kafelki **i** odrzucone pozostałe domeny.
2. `script-src` nie zawiera żadnego zewnętrznego originu — dostawca kafelków nie
   dostarcza kodu.
3. Popupy są budowane jako element DOM (`document.createElement` + `textContent`
   albo montowanie komponentu Vue), **nigdy** `bindPopup()` z łańcuchem HTML
   zbudowanym z danych. Treści z API (tytuł, opis, miejsce punktu) są tekstem,
   nie HTML (audyt poz. 15, `R-07`).
4. Kolory polilinii i markera pochodzą z tokenów motywu (`--utd-color-primary`,
   `--utd-color-error`), nie z literałów `#35444c` / `#ba1a1a` (AGENTS.md § 8.3,
   audyt poz. 13). W trybie ciemnym kafelki pozostają jasne — filtr
   `invert(1) hue-rotate(180deg)` na warstwie kafelków jest dopuszczalny, ale
   decyzja wizualna wymaga potwierdzenia na zrzucie ekranu (`F-17`, krok 5).
5. Kontener mapy ma własny kontekst warstw (`z-index`), bo Leaflet ustawia
   `z-index` 400+ i inaczej przykryłby `v-app-bar`.

### 9. Progi zmiany dostawcy (konkretne, nie „kiedyś")

Wymiana dostawcy kafelków wymaga **nowego ADR-a** i jest wywoływana przez trzy
zdarzenia, nie przez subiektywne „nie podoba się":

| # | Warunek | Wariant do rozważenia w nowym ADR-ze |
| --- | --- | --- |
| 1 | OpenStreetMap Foundation zgłasza nadmierne użycie albo blokuje ruch z naszych adresów IP | dostawca komercyjny z umową powierzenia i regionem UE **albo** własny serwer kafelków |
| 2 | Szczytowy ruch przekracza 1000 żądań kafelków na minutę | jw. |
| 3 | Administrator danych (Ordynariat Polowy WP) zażąda, żeby adres IP użytkownika nie opuszczał naszego stosu | **proxy kafelków** w API (koszt: ruch i opóźnienie na serwerze 2 vCPU) albo własny serwer kafelków |

Do czasu wystąpienia któregoś z tych warunków **nie budujemy** proxy kafelków —
oznaczałoby dodatkowy serwis do utrzymania bez rozwiązywania realnego problemu.

### 10. Współdzielenie kodu mapy

1. Adres kafelka, atrybucja i parametry warstwy leżą w `packages/shared`
   (`constants/maps.ts`) — obie aplikacje korzystają z tego samego dostawcy bez
   duplikacji.
2. Sam komponent renderujący (`MapView` u pielgrzyma, `CoordinatePicker` u
   organizatora) **nie jest** automatycznie przenoszony do `packages/ui`:
   przenosimy go tylko wtedy, gdy faktycznie użyje go obie aplikacje
   (zgodnie z uwagą z `E3-10`). Duplikacja kilkudziesięciu linii konfiguracji
   Leafletu jest tańsza niż paczka UI z API, którego używa jedna aplikacja.
3. Żadna aplikacja nie definiuje własnego URL-a kafelka ani własnej atrybucji.

## Konsekwencje

### Pozytywne

- Zero kosztów i zero kont: brak klucza API, brak umowy, brak płatności, brak
  konta do zgłoszenia.
- Brak dodatkowego obciążenia serwera — mapa nie kosztuje RAM-u ani przepustowości
  naszego hosta (to najmniejszy możliwy ślad operacyjny).
- Działa na starszych telefonach i w przeglądarkach bez WebGL.
- Jedno źródło prawdy dla dostawcy i atrybucji w obu aplikacjach.
- Geolokalizacja zostaje na urządzeniu — brak nowych danych osobowych w bazie.

### Negatywne / koszty

- **Transfer poza nasz stos**: adres IP i przybliżony obszar widzenia trafiają do
  dostawcy kafelków. Rozstrzygnięto to jawnie (§ 6), ale wymaga wpisu w
  `rodo.md` § 2 i § 9 i zgody administratora danych.
- **Podkładu mapy nie ma offline.** Świadomy kompromis: plan, trasa i punkty są
  dostępne, podkład nie. Alternatywa (własne kafelki) kosztowałaby osobny
  kontener i pipeline danych — nieopłacalne przy tej skali.
- **Zależność od decyzji osoby trzeciej** (polityka OSMF, dostępność serwera).
  Mitygacja: progi z § 9 i tryb offline działający bez podkładu.
- Podkład rastrowy wygląda inaczej w trybie ciemnym — decyzja wizualna wymaga
  potwierdzenia na zrzucie (`F-17`, krok 5).

### Neutralne

- Atrybucja jest widoczna — to warunek dostawcy, nie decyzja estetyczna.
- Poprawka kolorów na twardo i zabezpieczenie popupów wynikają z audytu
  prototypu, a nie z tego ADR-a, ale ten ADR je utrwala jako wymóg.
- Leaflet nie wymaga backendu i nie ma trybu „własny dostawca" w konfiguracji —
  adres kafelka jest zwykłą stałą, więc wymiana dostawcy nie wymaga zmian w API.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Google Maps (JS API)** | Wymaga klucza API i konta rozliczeniowego, przekazuje precyzyjną lokalizację do podmiotu spoza EOG, łamie AGENTS.md § 5 (zewnętrzne API bez zgody) i ADR-0010 pkt 10. Dodatkowo psuje inwariant projektu „zero kont użytkownika poza e-mailem". |
| **Mapbox GL JS / MapLibre GL JS** | MapLibre jest sensownym silnikiem, ale wymaga wektorowych kafelków i stylu — czyli **tego samego dostawcy**, którego problemu nie rozwiązuje, a do tego WebGL i cięższy bundel. Mapbox dodatkowo wymaga tokenu i rozliczeń. |
| **Dostawca komercyjny (MapTiler, Thunderforest, Stadia)** | Klucz API, koszt, umowa powierzenia i (często) serwery poza UE. Zostawiamy jako wariant w progu migracji (§ 9 pkt 1 i 2) — nie jako stan bieżący. |
| **Własny serwer kafelków (OpenMapTiles + TileServer w kontenerze)** | Osobny kontener i pipeline aktualizacji danych na serwerze 2 vCPU / 2 GB RAM, który już prowadzi API i workera push. Koszt operacyjny nieproporcjonalny do skali setek użytkowników. Zostaje jako wariant po przekroczeniu progów z § 9. |
| **Proxy kafelków przez własne API** | Dodatkowy serwis, dodatkowy hop i opóźnienie, ruch kafelków na naszym serwerze; szara strefa wobec polityki dostawcy przy pobieraniu hurtowym. Odrzucone teraz — wraca jako wariant, gdy administrator danych zażąda braku ujawniania IP (§ 9 pkt 3). |
| **Prefetch kafelków do cache service workera (offline)** | Pobieranie hurtowe zabronione przez dostawcę, mnoży rozmiar aplikacji i zmarnuje miejsce na telefonie. Zgodne z ADR-0005 jest cache'owanie **danych**, nie podkładu rastrowego. |
| **Statyczny obraz mapy zamiast Leaflet** | Brak interakcji, brak geolokalizacji, brak warstw i popupów — a to wymagania `F-17` i `E3-10`. |
| **Własne kafelki rastrowe generowane z danych OSM** | Jak własny serwer kafelków, plus dodatkowe obowiązki licencyjne wobec danych OSM i ich cykliczna aktualizacja. |
| **Rezygnacja z mapy** | Nie spełnia wymagań produktu (trasa, punkty wody, atrakcje) i nie jest tym, czego oczekuje użytkownik w terenie. |

## Powiązane

- [ADR-0004](0004-ui-framework-vuetify.md) — motyw, tokeny kolorów, brak zaokrągleń
- [ADR-0005](0005-pwa-offline-first.md) — offline-first, budżet bundla, `registerType`
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — dane osobowe, transfer poza EOG, rejestr czynności
- [ADR-0012](0012-powiadomienia-push.md) — kafelki nie wchodzą do `injectManifest.globPatterns`
- [ADR-0014](0014-kontrakt-warstwy-danych.md) — typ `MapPoint` i mapowanie pól `map_points`
- Dokumentacja: [`docs/architecture/rodo.md`](../architecture/rodo.md) § 2 i § 9 (wpis o dostawcy kafelków — wymagany przy implementacji `F-17`, ADR-0010 pkt 11), [`docs/architecture/model-danych.md`](../architecture/model-danych.md) § 3.9 (`map_points`)
- Weryfikacja: [`docs/recon/01-frontend-audit.md`](../recon/01-frontend-audit.md) poz. 13, 15, 18
- Issues: `F-17` (mapa u pielgrzyma), `E3-10` (CRUD punktów mapy), `R-06` (CSP), `R-07` (brak `v-html`, escapowanie popupów), `P-10` (podział chunków), `T-11` (test offline)
