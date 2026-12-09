# ADR-0072: Zapis offline bez panelu „Zapisane offline”

- **Status:** Proponowany
- **Data:** 2026-12-08
- **Decydenci:** agent AI na zlecenie właściciela repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** issue [#437](https://github.com/pasjonatprogramowania/ordynariat-app/issues/437), [ADR-0005](0005-pwa-offline-first.md) (PWA offline-first), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (dane osobowe), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md) (kolejka zapisów), `apps/web/src/stores/offline.ts`, `apps/web/src/views/OfflineSavedView.vue`

## Kontekst

Panel `/zapisane-offline` rozdzielał treści offline od miejsc, w których pielgrzym je czyta.
Pieśń przypięta w panelu nie była tam, gdzie się ją śpiewa. Użytkownik nie wiedział, co jest
zapisane i dlaczego. Dodatkowo panel był jedynym miejscem, z którego uruchamiało się grupową
synchronizację danych pielgrzymki (`syncAll`). Usunięcie panelu bez przeniesienia tej akcji
wyłączyłoby zapis kontaktów i dokumentów offline.

Weryfikacja na stosie `master` (2a7f1d0, Chromium, 390×844, z odcięciem sieci po wcześniejszym
wejściu online) pokazała:

- plan, śpiewnik, pieśń, modlitwy, mapa, aktualności, tłumacz i ustawienia zwracają treść offline,
- wyszukiwanie po tekście pieśni offline zwraca 0 wyników (online: 3). Przyczyna: `matchesOfflineSearch`
  sprawdza tylko tablice stringów, a zdekodowana pieśń trzyma `lines` jako obiekty `{ text, chords }`,
- „Moje konto” i „Kontakt” bez wcześniejszego zapisu kontaktów nie mają danych offline.

Ograniczenia: użycie w terenie bez zasięgu, osoby 30–70 lat na telefonie, wiele pielgrzymek
naraz, localStorage ~5 MB na przeglądarkę, dane osobowe wyłącznie dla zalogowanych (ADR-0010).

## Decyzja

Przyjmujemy wariant **A** z issue #437: treści zapisują się same, bez przycisku, a panel znika.

1. **Panel usunięty.** Usuwamy widok `OfflineSavedView.vue`, trasę `/zapisane-offline`, wpis w
   `NAV_TABS`, tytuł w `App.vue`, rozdział w bazie wiedzy chatbota i klucze tłumaczeń bez odwołań.
   Ustawienia paska zakładek nie mają już tej pozycji. `SavedPointsView` (punkty na trasie) zostaje:
   to inna funkcja, dane z API.

2. **Pieśni i modlitwy zapisują się przy otwarciu online.** Przycisk „Zapisz offline” w `SongView`
   i `PrayerView` znika. Udane wczytanie pieśni lub modlitwy zapisuje ją w migawce `offline`
   (`ordynariat:offline:v1`). Migawka trzyma co najwyżej **100 pieśni i 100 modlitw**; po przekroczeniu
   usuwamy wpis o najstarszym `savedAt`, a każde otwarcie go odświeża. Istniejące przypięte wpisy
   zostają, dopóki migawka mieści się w limicie. Panel nie miał limitu, więc użytkownik z ponad 100
   ręcznymi przypięciami straci przy pierwszym zapisie najdawniej otwarte. Przypadek jest rzadki;
   właściciel potwierdza ten kompromis przed wdrożeniem.

3. **Widoki offline czytają migawkę po slugu i pielgrzymce.** Klucz wpisu to `pielgrzymka:slug`, więc ta
   sama pieśń z dwóch pielgrzymek nie nadpisuje się. Fallback w `SongView`/`PrayerView` bierze wpis tylko
   wtedy, gdy `pilgrimage` pieśni równa się aktywnej pielgrzymce (gdy pielgrzymki nie ma, czyli tryb
   publiczny, slug wystarcza). Dzięki temu zmiana pielgrzymki offline nie pokazuje cudzych treści.
   Wpisy ze starego formatu (klucz = sam slug) są przepisywane pod nowy klucz przy odczycie.

4. **Synchronizacja tła dla treści pielgrzymki.** Gdy jest sieć i użytkownik jest zalogowany,
   przy starcie aplikacji i po odzyskaniu sieci odświeżamy plan, wydarzenia, punkty mapy, aktualności
   oraz pierwszą stronę śpiewnika i modlitw przez `cachedResult` (`fresh: true`). Synchronizacja nie
   częstsza niż raz na godzinę (próg liczony z `lastSyncAt`) i nie nakłada się sama na siebie.
   Przycisk „Zapisz dane pielgrzymki offline” znika.

5. **Dane osobowe bez zmiany zasad.** Kontakty i dokumenty trafiają do migawki wyłącznie wtedy, gdy
   zalogowany użytkownik otworzy ekran kontaktów lub dokumentów online (tak działa `ContactView`).
   Synchronizacja tła ich nie pobiera. Wylogowanie czyści je (`session.ts`). Gość ich nie zapisuje.
   **Zakres pielgrzymki:** każdy wpis ma pole `pilgrimage`, a odczyt filtruje po aktywnej pielgrzymce.
   Kontakty i dokumenty to osobne listy w jednej migawce, więc zapis zastępuje tylko swoją listę i zostawia wyłącznie
   wpisy zapisywanej pielgrzymki. Na urządzeniu są więc co najwyżej dwie pielgrzymki naraz: jedna z kontaktami
   i jedna z dokumentami, tak jak na `master`. Retencja nie jest przez to szersza niż dotąd. Trzymanie więcej
   niż jednej pielgrzymki w tej samej kategorii albo zapis danych wielu pielgrzymek naraz wymaga decyzji
   właściciela i wpisu w `docs/architecture/rodo.md`. Migawka pojawia się wyłącznie przy błędzie przejściowym (`retryable`:
   brak sieci, timeout, HTTP 429, 500, 502, 503, 504). Baner `offline.banner` mówi wtedy o braku
   połączenia także przy odpowiedziach serwera; to świadome uproszczenie. Błąd nieprzejściowy (np. 403)
   pokazuje komunikat, bez danych z migawki. Wpisy bez pola `pilgrimage` z dawnych migawek są pomijane
   przy odczycie i wrócą przy następnym otwarciu ekranu online.
   Decyzja zawężona celowo: automatyczne przechowywanie danych osobowych na urządzeniu bez otwarcia
   ekranu wymagałoby osobnej zgody właściciela (ADR-0010).

6. **Wyszukiwanie offline czyta tekst zwrotek.** `matchesOfflineSearch` przeszukuje `text` z obiektów
   `lines`, tak jak online przeszukuje `search_text`.

7. **Jeden wskaźnik trybu offline.** Zostaje `NetworkStatusBar` (pasek ostrzegawczy z komunikatem
   „Brak połączenia - pokazujemy dane zapisane na urządzeniu”). Ekrany treści nie pokazują
   osobnego komunikatu „brak połączenia”. Wyjątek: pusty stan przy pierwszym wejściu bez wcześniejszego
   zapisu, z komunikatem zamiast pustego ekranu.
   **Otwarte:** `ContactView`, `DocumentsView` i `DriveView` po nieudanym żądaniu pokazują jeszcze
   baner `offline.banner` przy danych z zapisu (`offlineFallback`). Ten baner mówi o źródle danych, nie
   o łączności, ale tekstem dubluje `NetworkStatusBar`. Usunięcie albo zostawienie to decyzja właściciela.

## Konsekwencje

### Pozytywne

- Treść, którą pielgrzym czyta, jest offline tam, gdzie ją czyta; nie ma osobnej listy do zrozumienia.
- Jedna reguła zapisu (otwarcie online) zamiast dwóch (przycisk plus cache), łatwiej ją testować E2E.
- Wyszukiwanie offline znajduje tekst zwrotek, tak jak online.

### Negatywne / koszty

- Migawka pieśni i modlitw rośnie z każdym otwarciem, do limitu 100 + 100 pozycji. Przy ~5 KB na pozycję to ~1 MB,
  więc mieści się w localStorage, ale przy ścisłych limitach przeglądarki trzeba obsłużyć błąd zapisu
  (już obsługiwany: `persist` łapie wyjątek, a stan zostaje w pamięci).
- Synchronizacja tła wykonuje do kilkunastu żądań co godzinę przy aktywnym użyciu. To koszt transferu
  na telefonie w terenie (dane mobilne), świadomie przyjęty.
- Dane osobowe pozostają pół-automatyczne: zapisują się przy otwarciu ekranu, a nie przy starcie.
  Rozbieżność z treścią pielgrzymki jest zamierzona i opisana w pkt 5.
- Konto (`Moje konto`) nadal nie ma cache. To poza zakresem tej decyzji, do osobnego zadania.

### Neutralne

- Nazwy `pinSong`/`pinPrayer` w store zostają (migawka nadal przechowuje pieśni i modlitwy). Zmiana
  nazwy to osobny refactor bez wpływu na zachowanie.
- Klucz `ordynariat:offline:v1` bez zmian: istniejące migawki odczytują się bez migracji.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wariant B: przycisk „Zapisz offline” przy pieśni i modlitwie, bez panelu | Dodatkowy krok w terenie, o którym użytkownik zapomina. Issue wskazuje A dla małych pozycji. |
| Zostawić panel i tylko poprawić jego treść | Rozdziela treści od miejsc czytania, czyli główny problem z issue. |
| Synchronizować co uruchomienie bez progu czasowego | Zbędny transfer danych mobilnych. Próg godzinowy wystarcza dla treści zmieniającej się rzadko. |
| Automatycznie zapisywać dane osobowe w tle | Przechowywanie PII na urządzeniu bez akcji użytkownika wymaga zgody właściciela (ADR-0010). |
| Zapisywać wszystkie pieśni pielgrzymki | Przekracza sensowny budżet localStorage. Limit 100 otwartych pozycji pokrywa realne użycie. |

## Powiązane

- Issues: [#437](https://github.com/pasjonatprogramowania/ordynariat-app/issues/437)
- ADR: [ADR-0005](0005-pwa-offline-first.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0017](0017-kolejka-offline-natywny-indexeddb.md), [ADR-0069](0069-nagrania-format-media-worker-cache-offline.md)
- Kod: `apps/web/src/stores/offline.ts`, `apps/web/src/views/SongView.vue`, `apps/web/src/views/PrayerView.vue`, `packages/api-client/src/repositories.ts`
