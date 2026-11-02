# ADR-0022: Zbiorczy import treści, paginacja i link do YouTube

- **Status:** Zatwierdzony
- **Data:** 2026-11-01
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-01), agent implementujący
- **Dotyczy:** [ADR-0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md), `apps/api/content/`, `scripts/content-build.mjs`, `apps/api/migrations/1751001200_content_bulk.js`, `apps/api/docker-entrypoint.sh`, `apps/web`

## Kontekst

Śpiewnik i modlitwy mają w repozytorium tylko dane demonstracyjne: 5 pieśni
i 5 modlitw w seedzie. Rzeczywista treść — 882 pieśni i 2589 modlitw, łącznie
3471 rekordów — jest dostępna jako dwa zrzuty markdown poza kodem aplikacji
i musi trafić do bazy przed pierwszym użyciem.

Ograniczenia:

- Pielgrzym używa telefonu w terenie; listy 2589 modlitw nie można pobierać
  w całości przy każdym wejściu ani filtrować wyłącznie w pamięci urządzenia.
- Wdrożenie nie może wymagać ręcznego kroku po starcie kontenera (D-14): treść
  musi być gotowa, zanim API zacznie odpowiadać.
- Import musi być bezpieczny przy każdym restarcie: bez duplikatów i bez
  kasowania rekordów zapisanych wcześniej.
- ADR-0018 wymaga źródła i weryfikacji do publikacji. Prawa licencyjne zostały
  wyłączone z zakresu zmianą ADR-0018 z 2026-11-01: licencja nie jest wymagana
  do publikacji i nie blokuje treści.
- Indywidualna recenzja 3471 rekordów przed startem jest nierealna. Właściciel
  produktu podejmuje decyzję zbiorczą i bierze na siebie jej skutki.
- Link do nagrania YouTube ma sens tylko wtedy, gdy wskazuje właściwe wykonanie.
  Automatyczne dopasowanie (wyszukiwanie lub API) myli pieśni o podobnych
  tytułach.
- Obowiązuje zakaz nowych zależności (AGENTS.md § 7); importer i generator
  używają standardowej biblioteki Node.

## Decyzja

Przyjmujemy, że treść śpiewnika i modlitw jest generowana z plików źródłowych,
importowana idempotentnie przy każdym starcie API, a klient czyta ją stronicami
z wyszukiwaniem po stronie serwera.

1. **Źródło i build.** Plikami źródłowymi są `apps/api/content/source/piesni.md`
   i `apps/api/content/source/modlitwy.md`. `npm run content:build` uruchamia
   `scripts/content-build.mjs` i zapisuje `apps/api/content/catalog.generated.json`
   w formacie `catalog.json` (`items` z `item_type` `song` albo `prayer`).
   Wynik: 882 pieśni i 2589 modlitw. `--sanitize` usuwa z pliku modlitw komentarze bloga, a e-maile i telefony zastępuje
   fikcyjnymi (`kontakt@example.com`, `+48 000 000 000`), żeby repo nie zawierało
   danych osobowych (AGENTS.md § 5 i § 14.7). Plik wygenerowany jest wersjonowany, ale nie
   edytowany ręcznie — zmianę treści wprowadza się w źródle i przebudowuje katalog.
2. **Import przy starcie.** `apps/api/docker-entrypoint.sh` stosuje migracje,
   uruchamia tymczasowe API, czeka na `/api/health`, a następnie wykonuje
   `node /app/apps/api/content/import.mjs` przy **każdym** starcie, niezależnie
   od `SEED_ON_START`. Błąd importu przerywa start kontenera; API nie serwuje
   częściowo zaimportowanej treści.
3. **Wersja i idempotencja.** Wersja treści to pierwsze 16 znaków skrótu SHA-256
   z obu plików katalogu (`catalog.json` i `catalog.generated.json`). Dla każdej
   pielgrzymki ze `status = "published"` importer sprawdza znacznik
   (`pilgrimage`, `version`) w kolekcji `content_imports`. Znacznik istnieje —
   import pominięty. Brak znacznika — rekordy są dopasowywane po `slug`
   (PATCH istniejącego, POST nowego), a znacznik zapisywany jest **po** udanym
   zapisie treści. Przerwany import nie zostawia znacznika, więc następny start
   ponawia całość.
4. **Zakres.** Import obejmuje wszystkie pielgrzymki ze `status = "published"`.
   Zmienna `CONTENT_PILGRIMAGE_SLUG` zawęża go do jednej pielgrzymki (testy
   i staging). Brak `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` kończy import
   ostrzeżeniem i kodem 0; produkcja wymaga tych zmiennych.
5. **Proweniencja zbiorcza.** Rekordy generowane dostają
   `verified_by = "pasjonatprogramowania"` (decyzja właściciela, nie recenzja
   drugiej osoby), `verified_at = source_accessed_at = 2026-11-01`,
   `source_name`/`source_url` zgodne ze źródłem, `license_status = "unknown"`,
   `review_status = "approved"`. `verification_note` jawnie mówi, że recenzja
   merytoryczna i korekta treści są do uzupełnienia. To świadome odstępstwo od
   procedury „drugiej osoby” z ADR-0018 pkt 3, zaakceptowane przez właściciela.
6. **Licencje.** Wymóg licencji z ADR-0018 nie jest egzekwowany dla importu
   zbiorczego: zgodnie ze zmianą ADR-0018 z 2026-11-01 prawa licencyjne są poza
   zakresem i nie blokują publikacji. Kolumny `license_status`, `license_code`,
   `license_url` i `attribution` pozostają w schemacie (dodała je migracja
   `1751000700_content_provenance.js`), są wypełniane wartością `unknown` lub
   pustymi wartościami i **nie są częścią bramki publikacji**. Ich usunięcie to
   przyszłe porządkowanie schematu, nie warunek startu.
7. **Bramka publikacji.** Migracja `1751001200_content_bulk.js` zmienia reguły
   `songs` i `prayers`: publiczny odczyt wymaga pielgrzymki `status = "published"`,
   `is_published = true` oraz niepustych `source_name`, `source_url`,
   `source_accessed_at`, `verified_at` i `verified_by`. Warunki licencji,
   `death_dates` i `attribution` znikają z bramki. Rollback przywraca poprzednią
   regułę z warunkami licencji.
8. **Schemat.** `songs` dostaje `search_text` (text, max 50000; tytuł i teksty
   wersów, spacje znormalizowane) oraz `youtube_url` (url, opcjonalny).
   `content_imports` przechowuje znacznik importu: `pilgrimage` (relacja,
   wymagane, kasowanie kaskadowe), `version` (text 32, wymagane), `imported_at`
   (date), `items` (number) oraz `created`/`updated`. Unikalny indeks
   `(pilgrimage, version)` pilnuje idempotencji. Wszystkie reguły API kolekcji
   są `null` — dostęp ma wyłącznie superuser i backend.
9. **Paginacja i wyszukiwanie.** Listy pieśni i modlitw są stronicowane po 30
   rekordów na stronę i filtrowane po stronie API. Wyszukiwanie pieśni korzysta
   z `search_text` (operator `~` PocketBase); modlitwy są wyszukiwane po `title`
   i `body`, bez dodatkowej kolumny. Widok szczegółu pobiera jeden rekord po
   `slug`. Klient cache'uje w `localStorage` pobrane strony (klucz zawiera
   pielgrzymkę, numer strony i rozmiar strony) oraz pojedyncze rekordy szczegółu
   (po `slug`), w istniejącej przestrzeni kluczy i wersji schematu (ADR-0005,
   ADR-0014); wynik wyszukiwania nie jest cache'owany, a cache służy tylko do
   natychmiastowego renderu i jest odświeżany w tle.
10. **YouTube.** `songs.youtube_url` wypełnia się wyłącznie linkiem do wykonania
    sprawdzonego przez człowieka. Gdy pole jest puste, UI pokazuje link do
    wyników wyszukiwania YouTube dla tytułu pieśni. Nie ma automatycznego
    dopasowania, embeda ani generowania identyfikatora filmu; słabe lub
    nieodpowiednie wykonanie oznacza brak zapisanego linku.
11. **Rollback.** Rollback migracji przywraca poprzednie reguły, usuwa
    `search_text` i kolekcję `content_imports`. `youtube_url` pozostaje jako
    opcjonalna kolumna dodana w tej samej migracji. Rollback nie usuwa
    zaimportowanych pieśni i modlitw — rekordy trzeba wycofać osobno.

## Konsekwencje

### Pozytywne

- Każda opublikowana pielgrzymka dostaje pełny śpiewnik i modlitwy bez ręcznego
  kroku po wdrożeniu.
- Kolejne restarty nie zapisują nic, dopóki treść się nie zmieni; jeden znacznik
  na pielgrzymkę i wersję zastępuje porównywanie tysięcy rekordów.
- Wyszukiwanie obejmuje cały zbiór po stronie serwera, a telefon pobiera 30
  rekordów na stronę zamiast tysięcy.
- Brak nowych zależności: generator, walidator i importer używają Node.
- Decyzja o publikacji 3471 rekordów jest zapisana w jednym miejscu i możliwa do
  cofnięcia bez zmiany kodu.

### Negatywne / koszty

- `verified_by` nie jest drugą osobą. Bramka przechodzi, ale gwarancja recenzji
  z ADR-0018 jest osłabiona; korekta treści zostaje długiem redakcyjnym.
- `license_status = "unknown"` przy 3471 rekordach; kolumny licencji zostają
  w schemacie jako nieużywana pozostałość do przyszłego uporządkowania.
- Pierwszy start zapisuje 3471 rekordów na każdą opublikowaną pielgrzymkę
  (osobne żądanie HTTP na rekord). Przy wielu pielgrzymkach czas startu rośnie
  liniowo.
- Wersja jest wspólna dla obu katalogów: zmiana jednego rekordu powoduje ponowny
  import wszystkich rekordów na wszystkich pielgrzymkach.
- Import nadpisuje po `slug` rekordy zaimportowane wcześniej; ręczna edycja
  takiego rekordu w panelu zostanie utracona przy następnej wersji treści.
- Import nie usuwa rekordów, które zniknęły ze źródła — pozostają opublikowane
  do ręcznego wycofania.
- Repozytorium rośnie o oczyszczone źródła markdown (ok. 6,4 MB) i wygenerowany
  katalog (ok. 10 MB); obraz API zawiera tylko katalog i importer.

### Neutralne

- Import działa po migracjach i po opcjonalnym seedzie: seed tworzy pielgrzymkę
  demo, którą importer uzupełnia. Nowo opublikowana pielgrzymka otrzyma treść
  przy następnym restarcie kontenera - publikacja nie wyzwala importu.
- Znaczniki `content_imports` kumulują się po jednym na pielgrzymkę i wersję;
  nie ma retencji ani czyszczenia.
- `DEFAULT_PER_PAGE` w `packages/shared` nadal wynosi 200 dla `songs`/`prayers`;
  30 to rozmiar strony widoku listy, nie wartość domyślna repozytorium.
- `content_imports` nie ma dostępu przez API dla roli `admin`; podgląd możliwy
  wyłącznie przez konto superusera.
- Wyszukiwanie modlitw po `body` zależy od operatora `~` PocketBase; przy bardzo
  dużym zbiorze może wymagać indeksu, ale 2589 rekordów tego nie uzasadnia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pobieranie całego zbioru do klienta i filtrowanie lokalnie | 3471 rekordów i 10 MB JSON na telefon w terenie; wyszukiwanie byłoby niepełne do końca pobierania, a cache zajmowałby miejsce potrzebne na plan i mapę. |
| Ręczne uruchamianie `npm run content:import` po wdrożeniu | Wdrożenie wymagałoby człowieka i kolejnego kroku po starcie; D-14 zakłada gotowość danych bez interwencji. |
| Seed SQL z treścią | Pomija walidację i bramkę proweniencji; seed jest w tym repo developerski i wyłączony na produkcji. |
| Osobny katalog JSON na pielgrzymkę | Duplikuje 3471 rekordów dla każdej pielgrzymki i rozjeżdża się przy każdej poprawce; jeden katalog i kopia w bazie są prostsze. |
| Import przy każdym starcie bez znacznika wersji | Tysiące zapisów przy każdym restarcie, wolny start i niepotrzebne obciążenie SQLite. |
| Zachowanie bramki licencji z `license_status = "unknown"` | Zablokowałoby wszystkie 3471 rekordy; właściciel wyłączył licencje z zakresu zmianą ADR-0018 z 2026-11-01. |
| Automatyczne dopasowanie nagrań YouTube (API lub wyszukiwanie) | Myli pieśni o podobnych tytułach, wymaga klucza i limitu API, a wynik nie jest weryfikowalny; link ma być sprawdzony przez człowieka. |
| Embed odtwarzacza YouTube dla zapisanego linku | Ładuje zewnętrzny iframe, nie działa offline i komplikuje CSP; link otwiera aplikację lub przeglądarkę. |
| Osobna kolekcja wyszukiwania lub FTS5 | Dodatkowa kolekcja i indeks do utrzymania; jeden denormalizowany tekst w `songs` wystarcza dla 882 pieśni. |
| `search_text` także dla modlitw | `body` jest już wyszukiwalne, a dodatkowa kolumna podwaja rozmiar treści bez realnego zysku. |

## Powiązane

- Issues: #156 (kontekst proweniencji)
- Dokumentacja: `docs/architecture/model-danych.md` § 3.5, 3.6a, 3.6b, 3.6c,
  `apps/api/content/README.md`
- ADR: [0005](0005-pwa-offline-first.md), [0014](0014-kontrakt-warstwy-danych.md),
  [0018](0018-proweniencja-tresci-spiewnika-i-modlitw.md)
