# Model danych — Ordynariat App

> **Status:** projekt zatwierdzony, implementacja w zadaniach `B-01`..`B-12`.
> **Realizuje:** [ADR-0002](../adr/0002-backend-pocketbase.md), [ADR-0003](../adr/0003-auth-email-otp.md), [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).
> **Zmiana tego pliku wymaga decyzji i — jeśli zmienia kontrakty — nowego ADR-a.**

## 1. Zasady ogólne

1. **Backend:** PocketBase (SQLite). Schema definiowana **wyłącznie** plikami migracji
   w `apps/api/migrations/`. Ręczna zmiana w panelu `/_/` jest błędem w procesie.
2. **Nazwy kolekcji:** `snake_case`, liczba mnoga, po angielsku.
   **Nazwy pól:** `snake_case`, po angielsku.
3. **Każda kolekcja treści i zapisów ma `pilgrimage`** (relacja do `pilgrimages`).
   To jest fundament wielodostępności — bez tego pola nie da się rozdzielić danych.
4. **Identyfikatory:** PocketBase generuje 15-znakowe ID. Nie używamy własnych kluczy
   liczbowych ani UUID-ów, chyba że jest ku temu powód (np. `slug` dla czytelnych adresów).
5. **Znaczniki czasu:** PocketBase prowadzi `created` i `updated` automatycznie, w UTC.
   Wszystkie kontenery mają `TZ=UTC`. Pola własne typu data przechowujemy jako UTC.
6. **Kwoty i liczby:** `number`, nigdy string. Wyjątek: wartości prezentacyjne
   (np. „2,4 km") rozbijamy na liczbę + jednostkę — string prezentacyjny to błąd modelu.
7. **Pola wyliczane w aplikacji, nie w bazie.** Baza przechowuje fakty.
8. **Soft delete tam, gdzie ważna jest historia** (`participants`: status `cancelled`
   zamiast usunięcia). Twarde usunięcie tylko dla realizacji prawa do usunięcia danych.

## 2. Role i uprawnienia

| Rola | Kto | Co może |
| --- | --- | --- |
| (niezalogowany) | każdy | widzi **publiczne** treści opublikowanych pielgrzymek (plan, pieśni, modlitwy, informacje) i może się zapisać, jeśli pielgrzymka ma otwarte zapisy |
| `user` | pielgrzym | wszystko powyżej + własny profil, własne zapisy, treści pielgrzymek, na które jest zapisany |
| `admin` | organizator | pełny dostęp do swoich pielgrzymek: uczestnicy, grupy, treści, eksport |

Rola jest polem wbudowanym kolekcji `users` (PocketBase: `role` w kolekcji typu auth).
**Nie tworzymy osobnej kolekcji ról.** Administrator systemu nadaje `admin` ręcznie
w panelu `/_/` lub przez migrację seedującą.

> **Uwaga implementacyjna:** dokładna semantyka operatorów w regułach PocketBase
> (`@request.auth.id`, porównania z pustym stringiem, obsługa `null`) **musi być
> zweryfikowana testem integracyjnym** (`B-04`, `T-05`). Reguły poniżej są projektem
> intencji, nie sprawdzonym kodem.

> **Rejestracja przy pierwszym żądaniu kodu:** PocketBase **nie tworzy** konta
> automatycznie przy `request-otp` dla nieznanego adresu. Wymagany jest hook
> `onRecordRequestOTPRequest` w `apps/api/hooks/`, który zakłada rekord
> w `users` z `role = "user"`. Bez tego hooka nowy użytkownik nigdy się nie
> zaloguje. To pierwszy test integracyjny projektu (`A-02`);
> szczegóły w [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md).

## 3. Kolekcje

### 3.1 `users` (typ: auth, wbudowana)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `email` | email | tak | unikalny; jedyny identyfikator logowania |
| `name` | text | nie | imię i nazwisko wpisane przez użytkownika (może być puste) |
| `phone` | text | nie | telefon kontaktowy |
| `role` | select | tak | `user` (domyślnie) | `admin` |
| `active_pilgrimage` | relation → `pilgrimages` | nie | ostatnio wybrana pielgrzymka — kontekst startowy UI |
| `consent_marketing` | bool | tak (domyślnie `false`) | zgoda na informacje organizacyjne |
| `last_login_at` | date | nie | do diagnostyki i audytu |

**Konfiguracja auth:**

| Ustawienie | Wartość | Uzasadnienie |
| --- | --- | --- |
| `passwordAuth.enabled` | **`false`** | nie ma haseł ([ADR-0003](../adr/0003-auth-email-otp.md)) |
| `otp.enabled` | **`true`** | logowanie kodem z e-maila |
| `otp.duration` | **900` s (15 min)** | wymóg właściciela produktu |
| `otp.length` | 6 | kompromis wygoda/entropia; bezpieczeństwo opiera się na limitach |
| `authToken.duration` | 2592000 (30 dni) | sesja długa, żeby offline działał dla zalogowanych |
| `createRule` | `null` (zamknięta) | konto zakłada wyłącznie hook OTP przy pierwszym kodzie; publiczny POST jest odrzucany |
| `verificationTemplate` | — | **nie używamy** weryfikacji e-mail osobnym linkiem; wystarcza potwierdzenie kodem |

Relacje użytkownik↔pielgrzymka wynikają z kolekcji `participants`, **nie** z listy
w rekordzie użytkownika. Jedno źródło prawdy.

### 3.2 `pilgrimages`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `name` | text | tak | np. „Pielgrzymka Wojskowa 2026" |
| `slug` | text (unikalny) | tak | identyfikator w adresach i logach, np. `pielgrzymka-2026` |
| `edition` | number | tak | rok lub numer edycji — do sortowania i filtrowania |
| `start_date` | date | tak | początek |
| `end_date` | date | tak | koniec |
| `description` | editor | nie | opis dla uczestników |
| `hero_image` | file | nie | zdjęcie nagłówkowe |
| `status` | select | tak | `draft` | `published` | `archived` |
| `enrollment_open` | bool | tak | czy przyjmujemy zapisy |
| `enrollment_opens_at` | date | nie | okno zapisów — od |
| `enrollment_closes_at` | date | nie | okno zapisów — do |
| `capacity` | number | nie | limit miejsc (`0`/puste = bez limitu) |
| `contact_name` | text | nie | osoba kontaktowa |
| `contact_phone` | text | nie | telefon kontaktowy |
| `contact_email` | email | nie | e-mail kontaktowy |
| `privacy_policy_url` | url | nie | link do klauzuli informacyjnej |
| `collect_pesel` | bool | tak (domyślnie `false`) | czy zbierać PESEL (patrz ADR-0010 § 2) |
| `retention_months` | number | nie (domyślnie `0`) | przesunięcie czystki danych w miesiącach (0–12) ponad `end_date` + 14 dni (ADR-0085) |
| `ical_token` | text (unikalny) | nie | nieodgadywalny token (min. 32 znaki) do publicznego feedu ICS — kalendarze w telefonach nie obsługują logowania OTP (zadanie C-01) |

> `status` decyduje o publicznym widoku treści. `enrollment_open` **i** okno dat
> decydują o możliwości zapisu. Pielgrzymka bez `end_date` nie może zostać zarchiwizowana.

### 3.3 `groups`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | kontekst |
| `name` | text | tak | np. „Grupa 1 — Biało-czerwona" |
| `leader_name` | text | nie | prowadzący |
| `leader_phone` | text | nie | kontakt |
| `color` | text | nie | kolor identyfikacyjny (hex) |
| `capacity` | number | nie | limit miejsc w grupie |
| `sort_order` | number | nie | kolejność prezentacji |
| `disabled_features` | select (wiele) | nie | wyłączone funkcje aplikacji dla grupy (ADR-0093); puste = wszystko włączone; zapis tylko admin |

### 3.4 `participants` — zapis na pielgrzymkę

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | **tak** | kontekst wielodostępności |
| `user` | relation → `users` | nie | puste dla zapisu „papierowego" prowadzonego przez admina |
| `group` | relation → `groups` | nie | przypisanie do grupy |
| `first_name` | text | tak | |
| `last_name` | text | tak | |
| `email` | email | tak | e-mail kontaktowy (może różnić się od konta) |
| `phone` | text | tak | |
| `birth_date` | date | nie | |
| `pesel` | text | nie | tylko gdy `pilgrimage.collect_pesel = true`; **domyślnie puste** |
| `address` | text | nie | adres zamieszkania |
| `shirt_size` | select | nie | `XS`..`XXXL` |
| `health_notes` | text | nie | **dane szczególnej kategorii (art. 9 RODO)** — tylko za osobną zgodą |
| `emergency_contact_name` | text | nie | osoba do kontaktu w nagłym wypadku |
| `emergency_contact_phone` | text | nie | |
| `status` | select | tak | `pending` | `confirmed` | `waitlist` | `cancelled` |
| `notes` | text | nie | notatki organizatora (niewidoczne dla uczestnika) |

**Zgody** (rejestrowane z datą i wersją treści — wymóg ADR-0010 § 3):

| Pole | Typ | Opis |
| --- | --- | --- |
| `consent_processing` | bool | zgoda na przetwarzanie danych — **wymagana do zapisu** |
| `consent_health` | bool | **osobna** zgoda na dane o zdrowiu (art. 9) — wymagana, jeśli `health_notes` niepuste |
| `consent_image` | bool | zgoda na wykorzystanie wizerunku |
| `consent_version` | text | wersja treści klauzuli, np. `2026-01` |
| `consent_at` | date | znacznik czasu wyrażenia zgód |
| `consent_source` | select | `web` (formularz) albo `paper` (zgoda papierowa wprowadzona przez organizatora) |
| `consent_ip_hash` | text | **skrót** adresu IP (nie pełny adres) |
| `deletion_requested_at` | date | znacznik wniosku o usunięcie danych; termin 30 dni liczony od tej daty |

**Reguły biznesowe (walidowane w hooku, nie tylko w UI):**
1. `user` = `@request.auth.id` dla zapisów przez użytkownika; puste dla zapisów admina.
2. `consent_processing` musi być `true` — inaczej odrzucenie.
3. Jeśli `health_notes` niepuste, `consent_health` musi być `true`.
4. Jeśli `pilgrimage.collect_pesel = false`, pole `pesel` musi być puste.
5. Zapis możliwy tylko gdy pielgrzymka ma `status = published` i `enrollment_open = true`
   i bieżąca data mieści się w oknie zapisów.
6. Duplikat: jeden `user` może mieć najwyżej jeden **nieanulowany** zapis
   na daną pielgrzymkę.
7. Gdy `capacity` jest osiągnięta, nowy zapis dostaje `status = waitlist`.

### 3.5 `songs` — pieśni (per pielgrzymka)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `slug` | text | tak | unikalny w obrębie pielgrzymki; używany w adresie `/spiewnik/:slug` |
| `title` | text | tak | |
| `author` | text | nie | |
| `category` | text | nie | np. „Maryjne", „Patriotyczne" |
| `tags` | json | nie | tablica stringów |
| `lines` | json | tak | `[{ "text": string, "chords": string }]` — `chords` to symbole rozdzielone spacją |
| `sort_order` | number | nie | kolejność w śpiewniku |
| `is_published` | bool | tak (domyślnie `false`) | publikacja wymaga pól proweniencji (3.6a) |
| `search_text` | text(50000) | nie | zdenormalizowany tytuł i teksty wersów do wyszukiwania serwerowego; wypełnia importer (3.6c) |
| `youtube_url` | url(512) | nie | link do zweryfikowanego wykonania; brak = UI pokazuje wyszukiwanie YouTube (ADR-0022) |

**Uwaga:** `lines` zostaje JSON-em (struktura wewnętrzna pieśni nie jest filtrowana
ani relacyjna). **Słownik chwytów `chords` NIE trafia do bazy** — to dane wejściowe
biblioteki `svguitar` i pozostaje w bundlu klienta
(`apps/web/src/features/songbook/data/chords.json`). Uzasadnienie: patrz audyt, poz. 6.
`search_text` nie jest źródłem prawdy — źródłem pozostają `title` i `lines`.

### 3.6 `prayers` — modlitwy (per pielgrzymka)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `slug` | text | tak | unikalny w obrębie pielgrzymki |
| `title` | text | tak | |
| `category` | text | nie | np. „Poranne", „Wieczorne" |
| `subtitle` | text | nie | dawna pole `sub` |
| `body` | editor | tak | treść; **renderowana jako tekst, nie HTML** (bez `v-html`) |
| `sort_order` | number | nie | |
| `is_published` | bool | tak | publikacja wymaga pól proweniencji (3.6a) |

Wyszukiwanie modlitw korzysta z pól `title` i `body`; osobna kolumna `search_text`
istnieje tylko w `songs` (ADR-0022).

### 3.6a Proweniencja treści (ADR-0018)

Pola wspólne dla `songs` i `prayers`. Bez nich nie da się odtworzyć źródła
publikacji, dlatego bramka publikacji jest w regule dostępu PocketBase, a nie
tylko w aplikacji.

| Pole | Typ | Opis |
| --- | --- | --- |
| `author_text` | text(200) | autor tekstu |
| `author_music` | text(200) | autor melodii |
| `translator` | text(200) | tłumacz (jeśli tekst jest tłumaczeniem) |
| `arrangement` | text(200) | autor opracowania/harmonizacji |
| `death_dates` | text(300) | daty śmierci wszystkich chronionych elementów albo `autor nieznany; wyd. <rok>` |
| `source_name` | text(300) | nazwa wydania lub dokumentu |
| `source_url` | url(512) | adres źródła (http/https) |
| `source_page` | text(120) | strona, pieśń lub sekcja źródła |
| `source_accessed_at` | date | data dostępu |
| `second_source_name` | text(300) | niezależne źródło tekstu (wymagane przez procedurę recenzji) |
| `second_source_url` | url(512) | adres drugiego źródła |
| `license_status` | select | `public_domain`, `cc_by`, `cc_by_sa`, `cc_by_nd`, `permission`, `licensed`, `unknown`, `forbidden`; **nie jest wymagany do publikacji** (pozostałość schematu, ADR-0022) |
| `license_code` | text(120) | numer licencji lub dokumentu zgody; nie jest wymagany do publikacji |
| `license_url` | url(512) | adres licencji; nie jest wymagany do publikacji |
| `attribution` | text(1000) | oznaczenie autorstwa; nie jest wymagane do publikacji |
| `verified_at` | date | data recenzji przez drugą osobę |
| `verified_by` | text(160) | identyfikator recenzenta (nie e-mail w plaintext) |
| `verification_note` | text(4000) | drugie źródło, różnice między wydaniami, uwagi |

**Bramka publikacji:** rekord jest publicznie czytelny tylko wtedy, gdy
pielgrzymka ma `status = "published"`, `is_published = true`, a `source_name`,
`source_url`, `source_accessed_at`, `verified_at` i `verified_by` są niepuste.
Pola licencji (`license_status`, `license_code`, `license_url`, `attribution`)
nie są częścią bramki — zmiana ADR-0018 z 2026-11-01 usuwa wymóg licencji,
a ADR-0022 rozstrzyga, że `license_status = "unknown"` nie blokuje publikacji.

`verified_by` jest **człowiekiem** — recenzentem, nie autorem wpisu i nie
agentem AI. Import zbiorczy (3.6c) wypełnia `verified_by =
"pasjonatprogramowania"` jako decyzję właściciela, a nie recenzję drugiej osoby;
to świadome odstępstwo od procedury z ADR-0018 pkt 3, zapisane w ADR-0022.
Pełny rejestr redakcyjny (wraz z drugim źródłem i notatkami) żyje w
`apps/api/content/catalog.json`; baza dostaje tylko pola z tabeli powyżej.

### 3.6b `content_imports` — znacznik importu treści (ADR-0022)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | kontekst; kasowanie kaskadowe razem z pielgrzymką |
| `version` | text(32) | tak | pierwsze 16 znaków SHA-256 z `catalog.json` i `catalog.generated.json` |
| `imported_at` | date | nie | znacznik czasu udanego importu |
| `items` | number | nie | liczba rekordów objętych importem |
| `created`, `updated` | autodate | — | prowadzone przez PocketBase |

> Unikalny indeks `idx_content_imports_pilgrimage_version` na `(pilgrimage, version)`
> pilnuje idempotencji. Wszystkie reguły API są `null` — rekordy widzi tylko
> backend i konto superusera. Jeden wiersz oznacza jedną wersję treści
> zaimportowaną do jednej pielgrzymki; wiersze nie są czyszczone automatycznie.

### 3.6c Import treści przy starcie API (ADR-0022)

1. `apps/api/docker-entrypoint.sh` stosuje migracje i uruchamia tymczasowe API;
   start czeka na `/api/health`.
2. `apps/api/content/import.mjs` czyta `catalog.json` (rejestr redakcyjny)
   i `catalog.generated.json` (882 pieśni i 2589 modlitw), waliduje oba pliki
   przez `validate.mjs` i liczy wspólną wersję (SHA-256, 16 znaków).
3. Dla każdej pielgrzymki `status = "published"` — albo jednej wskazanej przez
   `CONTENT_PILGRIMAGE_SLUG` — sprawdza znacznik w `content_imports`.
4. Brak znacznika: dopasowuje rekordy po `slug` (PATCH istniejącego, POST nowego),
   osobno `songs` i `prayers`, a na końcu zapisuje znacznik. Istniejący znacznik
   pomija pielgrzymkę bez zapisu.
5. Błąd walidacji kończy import przed pierwszym zapisem. Błąd jednej pielgrzymki
   nie zatrzymuje pozostałych, ale cały import kończy się kodem 1, a entrypoint
   przerywa start kontenera.
6. Brak `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` kończy import ostrzeżeniem i kodem 0.

Import nie usuwa rekordów usuniętych ze źródła. Ręczna edycja rekordu o tym samym
`slug` zostanie nadpisana przy następnej wersji treści. Wersja jest wspólna dla
obu katalogów, więc każda zmiana powoduje ponowny import na wszystkich
opublikowanych pielgrzymkach.

**Odczyt w kliencie:** listy pieśni i modlitw są stronicowane po 30 rekordów
i filtrowane po stronie API (`search_text` dla pieśni, `title`/`body` dla
modlitw); szczegół jest pobierany po `slug`. Cache w `localStorage` służy tylko
do natychmiastowego renderu i jest odświeżany w tle (ADR-0005, ADR-0014).

### 3.7 `plan_days` — dni pielgrzymki

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `date` | date | tak | **realna data ISO** (w prototypie był tylko string „Dzień 1: 15 sierpnia") |
| `day_number` | number | tak | 1, 2, 3… |
| `title` | text | nie | np. „Dzień 1 — Wyjście" |
| `route` | text | nie | opis trasy |
| `is_published` | bool | tak | |

### 3.8 `events` — wydarzenia w planie

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | denormalizacja dla prostych reguł dostępu |
| `day` | relation → `plan_days` | tak | |
| `slug` | text | tak | adres `/plan/:slug` |
| `title` | text | tak | |
| `type` | select | tak | `departure` | `mass` | `meal` | `rest` | `prayer` | `transport` | `other` |
| `starts_at` | date | tak | pełny znacznik czasu UTC |
| `ends_at` | date | nie | |
| `place_name` | text | nie | |
| `address` | text | nie | |
| `lat` | number | nie | |
| `lng` | number | nie | |
| `description` | text | nie | |
| `tips` | json | nie | tablica stringów |
| `groups` | relation (multi) → `groups` | nie | dla kogo jest to wydarzenie; puste = dla wszystkich |
| `contact_name` | text | nie | |
| `contact_role` | text | nie | |
| `contact_phone` | text | nie | |
| `sort_order` | number | nie | kolejność w dniu |

> Pole `type` **nie istnieje w prototypie** — to luka wykryta w mockupach
> (`docs/recon/02-stitch-design-spec.md`, sekcja „Luki").

### 3.9 `map_points` — punkty na mapie (per pielgrzymka)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `name` | text | tak | |
| `description` | text | nie | |
| `lat` | number | tak | |
| `lng` | number | tak | |
| `category` | text | nie | wolny tekst — własne typy organizatora (ADR-0037); NIE select |
| `distance_km` | number | nie | **przestarzałe** (ADR-0037): kolumna zostaje dla danych historycznych, kontrakt jej nie używa; odległość jest własnością trasy (`map_routes`), nie punktu |
| `is_published` | bool | tak | |

### 3.9.1 `map_routes` — trasy między punktami (per pielgrzymka)

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `name` | text | tak | max 160 |
| `description` | text | nie | max 1000 |
| `from` | relation → `map_points` | tak | punkt początkowy; musi należeć do tej samej pielgrzymki (hook) |
| `to` | relation → `map_points` | tak | punkt końcowy; różny od `from` (hook + formularz) |
| `is_published` | bool | nie | |
| `sort_order` | number | nie | kolejność tras |

> Spójność (`from != to`, oba punkty z pielgrzymki trasy) pilnuje hook
> `mapRoutesValidate.pb.js` — reguł API nie da się tak wyrazić (ADR-0037).

### 3.10 `user_points` — prywatne punkty użytkownika

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `user` | relation → `users` | tak | |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `name` | text | tak | |
| `lat` | number | tak | |
| `lng` | number | tak | |
| `note` | text | nie | |

> Widoczne **wyłącznie** dla właściciela. W prototypie punkty były w `localStorage`
> i ginęły przy czyszczeniu danych — po zalogowaniu mają być trwałe w bazie.

### 3.11 `favorites`

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `user` | relation → `users` | tak | |
| `pilgrimage` | relation → `pilgrimages` | tak | |
| `item_type` | select | tak | `song` | `prayer` |
| `item_id` | text | tak | ID rekordu z `songs` lub `prayers` |

> Zamiast trzech kolekcji (`favorite_songs`, `favorite_prayers`) jedno polimorficzne
> `favorites`. Uzasadnienie: identyczna logika, jedno miejsce do pilnowania reguł.
> Koszt: brak więzów klucza obcego — integralność pilnuje walidacja aplikacji.

### 3.11.1 `push_subscriptions` — subskrypcje powiadomień push

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `user` | relation → `users` | tak | właściciel subskrypcji |
| `pilgrimage` | relation → `pilgrimages` | nie | kontekst, jeśli subskrypcja dotyczy konkretnej pielgrzymki |
| `endpoint` | text (unikalny) | tak | adres endpointu push zwrócony przez przeglądarkę |
| `p256dh` | text | tak | klucz publiczny klienta |
| `auth` | text | tak | sekret uwierzytelniający |
| `user_agent` | text | nie | do diagnostyki i czyszczenia martwych subskrypcji |
| `consent_version` | text | nie | wersja treści zgody na powiadomienia, np. `2026-01` ([ADR-0012](../adr/0012-powiadomienia-push.md)) |
| `consent_at` | date | nie | znacznik czasu wyrażenia zgody na powiadomienia |

> Widoczne **wyłącznie** dla właściciela (`user = @request.auth.id`); organizator nie
> potrzebuje dostępu do treści subskrypcji. Wysyłka powiadomień (zadanie `C-03`) realizuje
> **[ADR-0012](../adr/0012-powiadomienia-push.md)**, który dodaje nowy cel przetwarzania
> danych osobowych — patrz [`rodo.md`](rodo.md) § 2 (rejestr czynności) i § 9 (transfer poza EOG).

### 3.11.2 `push_outbox` — kolejka powiadomień o zmianie planu

| Pole | Typ | Wymagane | Opis |
| --- | --- | --- | --- |
| `pilgrimage` | relation → `pilgrimages` | tak | kontekst (cascadeDelete) |
| `event` | relation → `events` | nie | wydarzenie, którego dotyczy zmiana |
| `title` | text | tak | zawsze `Zmiana planu` |
| `body` | text | tak | czytelny opis, np. `<data/godzina> — <tytuł>`; sanitowany z e-maili i telefonów |
| `url` | text | tak | `/plan/<slug>` — router aplikacji używa sluga, nie id |
| `attempts` | number | nie | liczba prób wysyłki (hook ustawia `0`; NumberField nie ma wartości domyślnej w schemacie) |
| `last_error` | text | nie | treść ostatniego błędu wysyłki |
| `sent_at` | date | nie | puste = do wysłania; worker ustawia przy wysyłce |

> **Reguły: wszystkie `null`** — brak dostępu przez API dla roli `user`; zapis
> wyłącznie przez hook (`pushNotifications.pb.js`), odczyt i aktualizacja przez
> konto techniczne workera. **Kolejka nie zawiera danych osobowych** — to komunikaty
> o wydarzeniach. **Retencja: 30 dni po `sent_at`**; wiersze niewysłane kasowane przy
> archiwizacji pielgrzymki ([ADR-0012](../adr/0012-powiadomienia-push.md) § 4).
> Indeksy: `idx_push_outbox_pending` (`sent_at`, `created`), `idx_push_outbox_pilgrimage` (`pilgrimage`).

### 3.12 `access_logs` — rejestr dostępu do danych osobowych

| Pole | Typ | Opis |
| --- | --- | --- |
| `user` | relation → `users` | kto przeglądał |
| `pilgrimage` | relation → `pilgrimages` | czego dotyczył dostęp |
| `action` | select | akcje dostępu (`list_participants`, `view_participant`, `update_participant`, `export_participants`, `export_own_data`, `delete_data`, `access_log.view`) oraz akcje panelu (`create_*`, `update_*`, `remove_*`, `assign_group`, `publish_plan`, `grant_role`, `revoke_role`, `change_email`, `export_consents`, `create_consent`, `request_deletion`) |
| `record_count` | number | ile rekordów objął dostęp |
| `details` | text | krótki, zanonimizowany opis operacji (np. cel eksportu), maks. 300 znaków |
| `created` | date | automatyczne |

> Wymóg ADR-0010 § 6. Retencja logów: 12 miesięcy.
>
> Weryfikacja generatora ERD (N-04, 2026-10-25): migracje `1751000300`
> i `1751000500` potwierdzają pola `user, pilgrimage, action, record_count,
> details, created` (plus automatyczne `updated`); słownik `action` rozszerzono
> w `1751000500` o akcje panelu. Rozjazd z E3-12 (`actor`, `occurred_at`,
> `ip_hash`, `user_agent`) rozstrzygnięto na korzyść migracji — wiążące są pola
> z tego paragrafu.

### 3.13 `email_messages` — kolejka i historia wysyłki

| Pole | Typ | Opis |
| --- | --- | --- |
| `to` | email | odbiorca (maskowany w logach aplikacji) |
| `template` | text | `otp` | `enrollment_confirmation` | `reminder` |
| `status` | select | `queued` | `sent` | `failed` |
| `error` | text | treść błędu dostawcy |
| `attempts` | number | liczba prób |
| `pilgrimage` | relation | kontekst (jeśli dotyczy) |
| `created` | date | |

> **Kody OTP NIE są tu zapisywane.** PocketBase trzyma je we **wbudowanej kolekcji
> systemowej `_otps`** (w SQLite, nie w pamięci procesu — dzięki temu kod przeżywa
> restart kontenera i wolną wysyłkę). Rekordy wygasłe są czyszczone zadaniem cron.
> Kolekcja `email_messages` służy **wyłącznie** do diagnostyki dostarczalności
> i ponowień — nigdy nie zawiera kodu.

### 3.14 `retention_reports` — raporty retencji (R-03)

> Od #507 czystka nie tworzy raportów (ADR-0085); kolekcja czeka na usunięcie (#508).

| Pole | Typ | Opis |
| --- | --- | --- |
| `scope_hash` | text (unikalny) | idempotencja raportu dla tego samego zakresu |
| `planned_for` | date | data wykonania po 30-dniowej karencji |
| `record_count` / `anonymized_count` | number | ile rekordów do usunięcia / anonimizacji |
| `scope_json` | json | identyfikatory rekordów objętych raportem (dowód procesu) |
| `status` | select | `planned` \| `approved` \| `executed` \| `cancelled` |
| `executed_at` / `executed_by` | date / text | kiedy i przez kogo wykonano |

### 3.15 `security_events` — zdarzenia bezpieczeństwa (R-08)

| Pole | Typ | Opis |
| --- | --- | --- |
| `type` | select | `otp_abuse` \| `otp_lockout` \| `rate_limit` \| `incident` |
| `email_masked` | text | maskowany adres (`j***@example.com`) |
| `email_hash` | text | nieodwracalny skrót do precyzyjnego resetu licznika |
| `ip_hash` | text | skrót IP (bez pełnego adresu) |
| `count` / `window_seconds` | number | licznik i okno czasowe |
| `occurred_at` | date | znacznik UTC |
| `details` | text | opis bez kodu OTP i danych osobowych |

### 3.16 `data_requests` — rejestr wniosków osób (R-04)

| Pole | Typ | Opis |
| --- | --- | --- |
| `user` | relation → `users` | wnioskodawca (puste dla wniosku papierowego) |
| `kind` | select | `access` \| `rectification` \| `export` \| `erasure` \| `restriction` \| `objection` |
| `received_at` / `due_at` | date | data wpływu i termin 30 dni |
| `status` | select | `open` \| `done` \| `overdue` |
| `evidence_url` / `notes` | url / text | dowód odpowiedzi, uwagi |

### 3.17 `deletion_tokens` — potwierdzenie usunięcia konta (R-04)

| Pole | Typ | Opis |
| --- | --- | --- |
| `user` | relation → `users` | właściciel wniosku |
| `token_hash` / `code_hash` | text (unikalny) | skróty tokenu i kodu (nigdy jawnie) |
| `expires_at` | date | ważność 15 minut |
| `attempts` | number | liczba błędnych prób (max 5) |
| `confirmed` | bool | czy kod został potwierdzony |

### 3.13.1 Zachowanie wbudowanego OTP, które wpływa na model

Ustalenia zweryfikowane na kodzie PocketBase 0.40.5 ([ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md)):

| Zachowanie | Konsekwencja dla modelu i UI |
| --- | --- |
| Kod jest wierszem w `_otps`, nie w pamięci | Wymaganie „kod nie może wygasnąć przed użyciem" jest spełnione; wolumen `pb_data` **musi** być w backupie |
| Ponowne żądanie **nie kasuje** poprzedniego kodu | Użytkownik może użyć starszego kodu — komunikat „użyj kodu z poprzedniej wiadomości" |
| Powyżej **10** świeżych kodów dla jednego adresu nowa wiadomość **nie jest wysyłana** | Twardy cooldown 60 s w UI i w hooku jest obowiązkowy, nie kosmetyczny |
| Limit prób: **5 na 180 s**, zahardkodowany | UI nie może pozwolić na szóstą próbę bez ponownego wysłania kodu |
| Limiter żądań domyślnie **wyłączony** i kluczowany po **IP** | Limity „per e-mail" wymagają własnego hooka z licznikiem w kolekcji |
| Po udanym logowaniu kod jest kasowany, a e-mail oznaczany jako zweryfikowany | Brak dodatkowej weryfikacji e-maila w modelu |

### 3.18 `feedback` — anonimowe opinie i zgłoszenia (ADR-0024)

Kolekcja celowo **nie ma** relacji `user` ani `pilgrimage` i nie przechowuje
adresu IP ani tokenu sesji. Pola: `source` (`song_report` albo
`anonymous_survey`), `category`, `message` (do 10 000 znaków), opcjonalne
`song_slug`/`song_title` oraz samoopisowe `university`, `university_other`,
`gender`, `age`. `createRule` jest publiczna; hook `feedback.pb.js` odrzuca
`anonymous_survey` (403), gdy `feedback_settings.anonymous_enabled` nie jest
`true`. Odczyt, edycja i usuwanie tylko admin.

### 3.19 `feedback_settings` — przełącznik anonimowej opinii (ADR-0024)

Jeden rekord `{ anonymous_enabled: bool }`; odczyt publiczny, zapis admin.
Brak rekordu oznacza `false` (opinia domyślnie wyłączona). Administrator
włącza ją, tworząc lub edytując rekord w panelu PocketBase.

### 3.21 `ai_provider_settings` — konfiguracja providera AI po stronie serwera (ADR-0080)

Kolekcja wewnętrzna (`listRule`/`viewRule`/`createRule`/`updateRule`/`deleteRule` = `null`, brak dostępu przez REST klienta).
Przechowuje po jednym rekordzie per `provider` (np. `cloudflare`): `enabled` (bool), `account_id` (text),
`api_token_enc` (text, `hidden: true`, szyfrowany AES-256-GCM przez `$security.encrypt`), `api_token_mask` (text, np. `cf_***1234`),
`chat_model`, `chat_fallback_model`, `stt_model`, `ocr_model`, `updated_by`. Odczyt maskowany oraz zapis wyłącznie przez
endpointy hooka `cloudflareAi.pb.js` dla roli `admin` / superadmina.

## 4. Reguły dostępu (API rules)

Poniżej **projekt intencji**. Składnia wymaga weryfikacji testem (`B-04`, `T-05`).
`@request.auth.role` to pole z kolekcji `users`.

| Kolekcja | List / View | Create | Update / Delete |
| --- | --- | --- | --- |
| `users` | własny rekord: `id = @request.auth.id`; admin: zwykli użytkownicy jego pielgrzymki lub bez przypisania (bez kont superadminów) | `null` (tylko hook OTP i superuser; konto startuje bez profilu i zgód) | własny rekord (bez `email`/`verified`/roli) lub superadmin; **admin nie zmienia e-maila ani `verified` i nie dotyka innych adminów**; usunięcie tylko przez superadmina/RODO, nigdy self-delete |
| `pilgrimages` | `status = "published"` (publicznie) | admin: wszystko | admin | admin |
| `groups` | pielgrzymka publiczna | admin | admin | admin |
| `participants` | własny rekord: `user = @request.auth.id` | admin: wszystkie w swoich pielgrzymkach | zalogowany dla siebie **lub** anonimowy, gdy zapisy otwarte; `user` musi być `@request.auth.id` albo puste | właściciel: tylko własne dane kontaktowe i tylko gdy `status != cancelled`; admin: wszystko |
| `songs`, `prayers` | `pilgrimage.status = "published"`, `is_published = true` **i** niepuste `source_name`, `source_url`, `source_accessed_at`, `verified_at`, `verified_by` (3.6a) | admin | admin | admin |
| `map_points`, `map_routes`, `plan_days`, `events` | `pilgrimage.status = "published"` **i** rekord opublikowany | admin | admin | admin |
| `user_points` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` |
| `favorites` | `user = @request.auth.id` | `user = @request.auth.id` | `user = @request.auth.id` |
| `push_subscriptions` | `user = @request.auth.id` | `user = @request.auth.id` oraz `pilgrimage` puste albo zgodne z `assigned_pilgrimage` (superadmin/demo: dowolne) | `user = @request.auth.id`; usunięcie tylko właściciel |
| `push_outbox` | brak dostępu (`null`) | tylko backend (hook) | brak dostępu (`null`) |
| `content_imports` | brak dostępu (`null`) | tylko backend (import) | brak dostępu (`null`) |
| `access_logs` | admin | tylko backend (hook) | zakaz edycji i usuwania |
| `email_messages` | admin | tylko backend (hook) | admin |
| `retention_reports` | superadministrator | tylko backend | superadministrator (bez usuwania) |
| `security_events` | superadministrator | tylko backend | zakaz edycji i usuwania |
| `data_requests` | superadministrator, admin własnej pielgrzymki (przez `user.assigned_pilgrimage`) lub właściciel | tylko backend | superadministrator lub admin własnej pielgrzymki (zmiana statusu) |
| `deletion_tokens` | brak | tylko backend | brak |

**Zasady, których nie wolno złamać:**

1. **Żadna reguła nie może pozwalać na dostęp do danych innej pielgrzymki** niż ta,
   do której użytkownik należy. To jest jedyny powód istnienia tego całego modelu.
2. **Każda nowa kolekcja z danymi osobowymi wymaga testu negatywnego** („A nie widzi B").
3. **Nie wyłączamy reguł „na czas testów"** w kodzie produkcyjnym.
4. Reguły są wąskie: jeśli reguła listy zwraca wszystko `.id != ""`, to znaczy, że
   ktoś zapomniał o filtrowaniu.

## 5. Diagram relacji

Diagram ERD jest **generowany z migracji** skryptem `node scripts/gen-erd.mjs`
(zadanie N-04, wariant A: parsowanie tekstowe `apps/api/migrations/*.js`).
Edytuj wyłącznie migracje, a potem uruchom generator — CI (`--check`) blokuje
rozjazd dokumentu i kodu.

<!-- ERD:START -->
<!-- WYGENEROWANO z migracji 2e3b737 2026-12-14 — nie edytuj ręcznie; uruchom: node scripts/gen-erd.mjs -->

```mermaid
erDiagram
    _otps {
        string _system "kolekcja systemowa: kody OTP"
    }
    _superusers {
        string _system "kolekcja systemowa: administratorzy techniczni"
    }
    access_logs {
        select action "wymagane"
        autodate created
        text details
        relation pilgrimage "-> pilgrimages"
        number record_count
        autodate updated
        relation user "-> users"
    }
    ai_provider_settings {
        text account_id
        text api_token_enc
        text api_token_mask
        text chat_fallback_model
        text chat_model
        autodate created
        bool enabled
        text ocr_model
        text provider "wymagane"
        text stt_model
        autodate updated
        text updated_by
    }
    chat_attendance_checks {
        relation created_by "-> users"
        date deadline "wymagane"
        text message
        relation pilgrimage "-> pilgrimages"
        text qr_token
        relation room "-> chat_rooms"
        select status "wymagane"
        text title "wymagane"
    }
    chat_attendance_entries {
        relation check "-> chat_attendance_checks"
        date confirmed_at
        select method
        relation room "-> chat_rooms"
        select status "wymagane"
        relation user "-> users"
    }
    chat_attendance_tokens {
        relation check "-> chat_attendance_checks"
        autodate created
        relation created_by "-> users"
        relation room "-> chat_rooms"
        text token "wymagane"
        autodate updated
    }
    chat_key_backups {
        text blob "wymagane"
        autodate created
        autodate updated
        relation user "-> users"
    }
    chat_mention_groups {
        autodate created
        relation created_by "-> users"
        relation members "-> users"
        relation room "-> chat_rooms"
        text tag "wymagane"
        autodate updated
    }
    chat_message_archive {
        text ciphertext
        autodate created
        text iv
        number key_version
        relation message "-> chat_messages"
        autodate updated
    }
    chat_messages {
        file attachments
        relation author "-> users"
        text author_name "wymagane"
        text body
        text ciphertext
        autodate created
        date deleted_at
        relation deleted_by "-> users"
        relation dm_participants "-> users"
        relation group "-> groups"
        text iv
        number key_version
        json link_urls
        json mentions
        relation pilgrimage "-> pilgrimages"
        relation poll "-> chat_polls"
        text reply_author_name
        text reply_preview
        relation reply_to "-> chat_messages"
        relation room "-> chat_rooms"
        text room_type
        text system_kind
        json system_meta
        select type "wymagane"
        autodate updated
    }
    chat_pins {
        relation author "-> users"
        text author_name "wymagane"
        text body "wymagane"
        relation dm_participants "-> users"
        date event_at
        date expires_at
        relation group "-> groups"
        select kind "wymagane"
        relation map_point "-> map_points"
        relation message "-> chat_messages"
        relation pilgrimage "-> pilgrimages"
        relation room "-> chat_rooms"
        text room_type
        text title
    }
    chat_poll_votes {
        autodate created
        text option_id "wymagane"
        relation poll "-> chat_polls"
        autodate updated
        relation user "-> users"
    }
    chat_polls {
        relation author "-> users"
        date closes_at
        autodate created
        bool multi
        json options "wymagane"
        text question "wymagane"
        relation room "-> chat_rooms"
        autodate updated
    }
    chat_push_outbox {
        number attempts
        text body "wymagane"
        json cipher_preview
        autodate created
        text last_error
        relation message
        relation room "-> chat_rooms"
        date sent_at
        text title "wymagane"
        autodate updated
        text url "wymagane"
        relation user "-> users"
    }
    chat_reactions {
        autodate created
        text emoji "wymagane"
        relation message "-> chat_messages"
        autodate updated
        relation user "-> users"
    }
    chat_room_keys {
        autodate created
        text created_by
        bool epoch_root
        number key_version "wymagane"
        relation room "-> chat_rooms"
        autodate updated
        relation user "-> users"
        text wrapped_key "wymagane"
    }
    chat_room_prefs {
        text color
        text folder
        date last_shared_at
        bool muted
        relation room "-> chat_rooms"
        relation user "-> users"
    }
    chat_rooms {
        autodate created
        text description
        json dm_labels
        text dm_pair_key
        relation dm_participants "-> users"
        relation group "-> groups"
        date last_message_at
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        select room_type
        autodate updated
    }
    chat_user_keys {
        autodate created
        text public_key "wymagane"
        autodate updated
        relation user "-> users"
    }
    content_imports {
        autodate created
        date imported_at
        number items
        relation pilgrimage "-> pilgrimages"
        autodate updated
        text version "wymagane"
    }
    data_requests {
        autodate created
        date due_at "wymagane"
        url evidence_url
        select kind "wymagane"
        text notes
        date received_at "wymagane"
        select status "wymagane"
        autodate updated
        relation user "-> users"
    }
    deletion_tokens {
        number attempts
        text code_hash "wymagane"
        bool confirmed
        autodate created
        date expires_at "wymagane"
        text token_hash "wymagane"
        autodate updated
        relation user "-> users"
    }
    drive_links {
        autodate created
        text description "wymagane"
        relation groups "-> groups"
        relation pilgrimage "-> pilgrimages"
        number sort_order
        autodate updated
        text url "wymagane"
    }
    email_messages {
        number attempts
        autodate created
        text error
        relation pilgrimage "-> pilgrimages"
        select status
        text template
        email to
        autodate updated
    }
    events {
        text address
        text contact_name
        text contact_phone
        text contact_role
        autodate created
        relation day "-> plan_days"
        text description
        date ends_at
        relation groups "-> groups"
        number lat
        number lng
        relation pilgrimage "-> pilgrimages"
        text place_name
        text slug "wymagane"
        number sort_order
        date starts_at "wymagane"
        json tips
        text title "wymagane"
        select type "wymagane"
        autodate updated
    }
    favorites {
        autodate created
        text item_id "wymagane"
        select item_type "wymagane"
        relation pilgrimage "-> pilgrimages"
        autodate updated
        relation user "-> users"
    }
    feedback {
        select age
        select category "wymagane"
        autodate created
        select gender
        text message "wymagane"
        text song_slug
        text song_title
        select source "wymagane"
        select university
        text university_other
        autodate updated
    }
    feedback_settings {
        bool anonymous_enabled
        autodate created
        autodate updated
    }
    groups {
        number capacity
        text color
        autodate created
        text created_by
        select disabled_features
        text leader_name
        relation leader_participant "-> participants"
        text leader_phone
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        number sort_order
        autodate updated
    }
    idempotency_keys {
        text collection "wymagane"
        autodate created
        text key "wymagane"
        text owner "wymagane"
        text record_id
    }
    map_points {
        text category
        autodate created
        text description
        number distance_km
        text icon
        bool is_published
        number lat "wymagane"
        number lng "wymagane"
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        autodate updated
    }
    map_routes {
        autodate created
        text description
        relation from "-> map_points"
        bool is_published
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        number sort_order
        relation to "-> map_points"
        autodate updated
    }
    media_worker {
    }
    news {
        text author_name
        text author_phone
        text author_role
        text body "wymagane"
        autodate created
        text excerpt
        file file
        url file_url
        file image
        url image_url
        bool is_published
        text link_title
        url link_url
        relation pilgrimage "-> pilgrimages"
        date published_at
        number sort_order
        text title "wymagane"
        autodate updated
    }
    participants {
        text address
        date birth_date
        date consent_at
        text consent_custom_type
        bool consent_health
        bool consent_image
        text consent_ip_hash
        bool consent_processing
        select consent_source
        text consent_version
        autodate created
        date deletion_requested_at
        email email "wymagane"
        text emergency_contact_name
        text emergency_contact_phone
        text first_name "wymagane"
        relation group "-> groups"
        text health_notes
        text last_name "wymagane"
        text military_unit
        text notes
        text pesel
        text phone "wymagane"
        relation pilgrimage "-> pilgrimages"
        text position
        text rank
        select shirt_size
        select status "wymagane"
        autodate updated
        relation user "-> users"
    }
    people {
        autodate created
        email email
        text name "wymagane"
        text notes
        text phone
        relation pilgrimage "-> pilgrimages"
        text role
        number sort_order
        autodate updated
    }
    pilgrimage_documents {
        autodate created
        text description
        file file
        text file_url
        bool is_published
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        number sort_order
        autodate updated
    }
    pilgrimages {
        number capacity
        bool collect_pesel
        email contact_email
        text contact_name
        text contact_phone
        autodate created
        editor description
        number edition "wymagane"
        date end_date "wymagane"
        date enrollment_closes_at
        bool enrollment_open
        date enrollment_opens_at
        file hero_image
        text ical_token
        text name "wymagane"
        url privacy_policy_url
        number retention_months "wymagane"
        text slug "wymagane"
        date start_date "wymagane"
        select status "wymagane"
        autodate updated
    }
    plan_days {
        autodate created
        date date "wymagane"
        number day_number "wymagane"
        bool is_published
        relation pilgrimage "-> pilgrimages"
        text route
        text title
        autodate updated
    }
    prayers {
        editor body "wymagane"
        text category
        number content_length
        autodate created
        bool is_published
        relation pilgrimage "-> pilgrimages"
        text search_text
        text slug "wymagane"
        number sort_order
        text subtitle
        text title "wymagane"
        autodate updated
    }
    push_outbox {
        number attempts
        text body "wymagane"
        autodate created
        relation event "-> events"
        text last_error
        relation pilgrimage "-> pilgrimages"
        date sent_at
        text title "wymagane"
        autodate updated
        text url "wymagane"
    }
    push_subscriptions {
        text auth "wymagane"
        date consent_at
        text consent_version
        autodate created
        text endpoint "wymagane"
        text p256dh "wymagane"
        relation pilgrimage "-> pilgrimages"
        autodate updated
        relation user "-> users"
        text user_agent
    }
    recording_categories {
        autodate created
        text description
        text name "wymagane"
        relation pilgrimage "-> pilgrimages"
        number sort_order
        autodate updated
    }
    recording_sources {
        autodate created
        file file "wymagane"
        relation recording "-> recordings"
        autodate updated
    }
    recordings {
        file audio
        relation category "-> recording_categories"
        autodate created
        text description
        number duration_s
        text error
        number size_bytes
        number sort_order
        select status "wymagane"
        text title "wymagane"
        autodate updated
    }
    retention_reports {
        number anonymized_count
        autodate created
        date executed_at
        text executed_by
        date planned_for "wymagane"
        number record_count
        text scope_hash "wymagane"
        json scope_json "wymagane"
        select status "wymagane"
        autodate updated
    }
    security_events {
        number count
        autodate created
        text details
        text email_hash
        text email_masked
        text ip_hash
        date occurred_at "wymagane"
        select type "wymagane"
        autodate updated
        number window_seconds
    }
    songs {
        text author
        text category
        number content_length
        autodate created
        bool is_published
        json lines "wymagane"
        relation pilgrimage "-> pilgrimages"
        text search_text
        text slug "wymagane"
        number sort_order
        json tags
        text title "wymagane"
        autodate updated
        url youtube_url
    }
    user_points {
        autodate created
        number lat "wymagane"
        number lng "wymagane"
        text name "wymagane"
        text note
        relation pilgrimage "-> pilgrimages"
        autodate updated
        relation user "-> users"
    }
    users {
        relation active_pilgrimage "-> pilgrimages"
        relation assigned_pilgrimage "-> pilgrimages"
        bool consent_marketing
        bool demo_all_pilgrimages
        relation guardian_group "-> groups"
        bool is_superadmin
        date last_login_at
        text phone
        select role "wymagane"
    }
    chat_attendance_checks ||--o{ chat_attendance_entries : check
    chat_attendance_checks ||--o{ chat_attendance_tokens : check
    chat_messages ||--o{ chat_message_archive : message
    chat_messages ||--o{ chat_messages : reply_to
    chat_messages ||--o{ chat_pins : message
    chat_messages ||--o{ chat_reactions : message
    chat_polls ||--o{ chat_messages : poll
    chat_polls ||--o{ chat_poll_votes : poll
    chat_rooms ||--o{ chat_attendance_checks : room
    chat_rooms ||--o{ chat_attendance_entries : room
    chat_rooms ||--o{ chat_attendance_tokens : room
    chat_rooms ||--o{ chat_mention_groups : room
    chat_rooms ||--o{ chat_messages : room
    chat_rooms ||--o{ chat_pins : room
    chat_rooms ||--o{ chat_polls : room
    chat_rooms ||--o{ chat_push_outbox : room
    chat_rooms ||--o{ chat_room_keys : room
    chat_rooms ||--o{ chat_room_prefs : room
    events ||--o{ push_outbox : event
    groups ||--o{ chat_messages : group
    groups ||--o{ chat_pins : group
    groups ||--o{ chat_rooms : group
    groups ||--o{ participants : group
    groups ||--o{ users : guardian_group
    groups }o--o{ drive_links : groups
    groups }o--o{ events : groups
    map_points ||--o{ chat_pins : map_point
    map_points ||--o{ map_routes : from
    map_points ||--o{ map_routes : to
    participants ||--o{ groups : leader_participant
    pilgrimages ||--o{ access_logs : pilgrimage
    pilgrimages ||--o{ chat_attendance_checks : pilgrimage
    pilgrimages ||--o{ chat_messages : pilgrimage
    pilgrimages ||--o{ chat_pins : pilgrimage
    pilgrimages ||--o{ chat_rooms : pilgrimage
    pilgrimages ||--o{ content_imports : pilgrimage
    pilgrimages ||--o{ drive_links : pilgrimage
    pilgrimages ||--o{ email_messages : pilgrimage
    pilgrimages ||--o{ events : pilgrimage
    pilgrimages ||--o{ favorites : pilgrimage
    pilgrimages ||--o{ groups : pilgrimage
    pilgrimages ||--o{ map_points : pilgrimage
    pilgrimages ||--o{ map_routes : pilgrimage
    pilgrimages ||--o{ news : pilgrimage
    pilgrimages ||--o{ participants : pilgrimage
    pilgrimages ||--o{ people : pilgrimage
    pilgrimages ||--o{ pilgrimage_documents : pilgrimage
    pilgrimages ||--o{ plan_days : pilgrimage
    pilgrimages ||--o{ prayers : pilgrimage
    pilgrimages ||--o{ push_outbox : pilgrimage
    pilgrimages ||--o{ push_subscriptions : pilgrimage
    pilgrimages ||--o{ recording_categories : pilgrimage
    pilgrimages ||--o{ songs : pilgrimage
    pilgrimages ||--o{ user_points : pilgrimage
    pilgrimages ||--o{ users : active_pilgrimage
    pilgrimages ||--o{ users : assigned_pilgrimage
    plan_days ||--o{ events : day
    recording_categories ||--o{ recordings : category
    recordings ||--o{ recording_sources : recording
    users ||--o{ access_logs : user
    users ||--o{ chat_attendance_checks : created_by
    users ||--o{ chat_attendance_entries : user
    users ||--o{ chat_attendance_tokens : created_by
    users ||--o{ chat_key_backups : user
    users ||--o{ chat_mention_groups : created_by
    users ||--o{ chat_messages : author
    users ||--o{ chat_messages : deleted_by
    users ||--o{ chat_pins : author
    users ||--o{ chat_poll_votes : user
    users ||--o{ chat_polls : author
    users ||--o{ chat_push_outbox : user
    users ||--o{ chat_reactions : user
    users ||--o{ chat_room_keys : user
    users ||--o{ chat_room_prefs : user
    users ||--o{ chat_user_keys : user
    users ||--o{ data_requests : user
    users ||--o{ deletion_tokens : user
    users ||--o{ favorites : user
    users ||--o{ participants : user
    users ||--o{ push_subscriptions : user
    users ||--o{ user_points : user
    users }o--o{ chat_mention_groups : members
    users }o--o{ chat_messages : dm_participants
    users }o--o{ chat_pins : dm_participants
    users }o--o{ chat_rooms : dm_participants
```

### Tabela: pole → dane osobowe → retencja

Kolekcje systemowe `_otps` i `_superusers` nie mają pól domenowych (kody OTP trzyma `_otps`, patrz § 3.13.1).

| Pole | Typ | Dane osobowe | Retencja |
| --- | --- | --- | --- |
| access_logs.action | select | nie | brak danych osobowych |
| access_logs.created | autodate | nie | brak danych osobowych |
| access_logs.details | text | nie | brak danych osobowych |
| access_logs.pilgrimage | relation | nie | brak danych osobowych |
| access_logs.record_count | number | nie | brak danych osobowych |
| access_logs.updated | autodate | nie | brak danych osobowych |
| access_logs.user | relation | tak | 14 dni |
| ai_provider_settings.account_id | text | nie | brak danych osobowych |
| ai_provider_settings.api_token_enc | text | nie | brak danych osobowych |
| ai_provider_settings.api_token_mask | text | nie | brak danych osobowych |
| ai_provider_settings.chat_fallback_model | text | nie | brak danych osobowych |
| ai_provider_settings.chat_model | text | nie | brak danych osobowych |
| ai_provider_settings.created | autodate | nie | brak danych osobowych |
| ai_provider_settings.enabled | bool | nie | brak danych osobowych |
| ai_provider_settings.ocr_model | text | nie | brak danych osobowych |
| ai_provider_settings.provider | text | nie | brak danych osobowych |
| ai_provider_settings.stt_model | text | nie | brak danych osobowych |
| ai_provider_settings.updated | autodate | nie | brak danych osobowych |
| ai_provider_settings.updated_by | text | nie | brak danych osobowych |
| chat_attendance_checks.created_by | relation | nie | brak danych osobowych |
| chat_attendance_checks.deadline | date | nie | brak danych osobowych |
| chat_attendance_checks.message | text | nie | brak danych osobowych |
| chat_attendance_checks.pilgrimage | relation | nie | brak danych osobowych |
| chat_attendance_checks.qr_token | text | nie | brak danych osobowych |
| chat_attendance_checks.room | relation | nie | brak danych osobowych |
| chat_attendance_checks.status | select | nie | brak danych osobowych |
| chat_attendance_checks.title | text | nie | brak danych osobowych |
| chat_attendance_entries.check | relation | nie | brak danych osobowych |
| chat_attendance_entries.confirmed_at | date | nie | brak danych osobowych |
| chat_attendance_entries.method | select | nie | brak danych osobowych |
| chat_attendance_entries.room | relation | nie | brak danych osobowych |
| chat_attendance_entries.status | select | nie | brak danych osobowych |
| chat_attendance_entries.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_attendance_tokens.check | relation | nie | brak danych osobowych |
| chat_attendance_tokens.created | autodate | nie | brak danych osobowych |
| chat_attendance_tokens.created_by | relation | nie | brak danych osobowych |
| chat_attendance_tokens.room | relation | nie | brak danych osobowych |
| chat_attendance_tokens.token | text | nie | brak danych osobowych |
| chat_attendance_tokens.updated | autodate | nie | brak danych osobowych |
| chat_key_backups.blob | text | nie | brak danych osobowych |
| chat_key_backups.created | autodate | nie | brak danych osobowych |
| chat_key_backups.updated | autodate | nie | brak danych osobowych |
| chat_key_backups.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_mention_groups.created | autodate | nie | brak danych osobowych |
| chat_mention_groups.created_by | relation | nie | brak danych osobowych |
| chat_mention_groups.members | relation | nie | brak danych osobowych |
| chat_mention_groups.room | relation | nie | brak danych osobowych |
| chat_mention_groups.tag | text | nie | brak danych osobowych |
| chat_mention_groups.updated | autodate | nie | brak danych osobowych |
| chat_message_archive.ciphertext | text | nie | brak danych osobowych |
| chat_message_archive.created | autodate | nie | brak danych osobowych |
| chat_message_archive.iv | text | nie | brak danych osobowych |
| chat_message_archive.key_version | number | nie | brak danych osobowych |
| chat_message_archive.message | relation | nie | brak danych osobowych |
| chat_message_archive.updated | autodate | nie | brak danych osobowych |
| chat_messages.attachments | file | nie | brak danych osobowych |
| chat_messages.author | relation | nie | brak danych osobowych |
| chat_messages.author_name | text | nie | brak danych osobowych |
| chat_messages.body | text | nie | brak danych osobowych |
| chat_messages.ciphertext | text | nie | brak danych osobowych |
| chat_messages.created | autodate | nie | brak danych osobowych |
| chat_messages.deleted_at | date | nie | brak danych osobowych |
| chat_messages.deleted_by | relation | nie | brak danych osobowych |
| chat_messages.dm_participants | relation | nie | brak danych osobowych |
| chat_messages.group | relation | nie | brak danych osobowych |
| chat_messages.iv | text | nie | brak danych osobowych |
| chat_messages.key_version | number | nie | brak danych osobowych |
| chat_messages.link_urls | json | nie | brak danych osobowych |
| chat_messages.mentions | json | nie | brak danych osobowych |
| chat_messages.pilgrimage | relation | nie | brak danych osobowych |
| chat_messages.poll | relation | nie | brak danych osobowych |
| chat_messages.reply_author_name | text | nie | brak danych osobowych |
| chat_messages.reply_preview | text | nie | brak danych osobowych |
| chat_messages.reply_to | relation | nie | brak danych osobowych |
| chat_messages.room | relation | nie | brak danych osobowych |
| chat_messages.room_type | text | nie | brak danych osobowych |
| chat_messages.system_kind | text | nie | brak danych osobowych |
| chat_messages.system_meta | json | nie | brak danych osobowych |
| chat_messages.type | select | nie | brak danych osobowych |
| chat_messages.updated | autodate | nie | brak danych osobowych |
| chat_pins.author | relation | nie | brak danych osobowych |
| chat_pins.author_name | text | nie | brak danych osobowych |
| chat_pins.body | text | nie | brak danych osobowych |
| chat_pins.dm_participants | relation | nie | brak danych osobowych |
| chat_pins.event_at | date | nie | brak danych osobowych |
| chat_pins.expires_at | date | nie | brak danych osobowych |
| chat_pins.group | relation | nie | brak danych osobowych |
| chat_pins.kind | select | nie | brak danych osobowych |
| chat_pins.map_point | relation | nie | brak danych osobowych |
| chat_pins.message | relation | nie | brak danych osobowych |
| chat_pins.pilgrimage | relation | nie | brak danych osobowych |
| chat_pins.room | relation | nie | brak danych osobowych |
| chat_pins.room_type | text | nie | brak danych osobowych |
| chat_pins.title | text | nie | brak danych osobowych |
| chat_poll_votes.created | autodate | nie | brak danych osobowych |
| chat_poll_votes.option_id | text | nie | brak danych osobowych |
| chat_poll_votes.poll | relation | nie | brak danych osobowych |
| chat_poll_votes.updated | autodate | nie | brak danych osobowych |
| chat_poll_votes.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_polls.author | relation | nie | brak danych osobowych |
| chat_polls.closes_at | date | nie | brak danych osobowych |
| chat_polls.created | autodate | nie | brak danych osobowych |
| chat_polls.multi | bool | nie | brak danych osobowych |
| chat_polls.options | json | nie | brak danych osobowych |
| chat_polls.question | text | nie | brak danych osobowych |
| chat_polls.room | relation | nie | brak danych osobowych |
| chat_polls.updated | autodate | nie | brak danych osobowych |
| chat_push_outbox.attempts | number | nie | brak danych osobowych |
| chat_push_outbox.body | text | nie | brak danych osobowych |
| chat_push_outbox.cipher_preview | json | nie | brak danych osobowych |
| chat_push_outbox.created | autodate | nie | brak danych osobowych |
| chat_push_outbox.last_error | text | nie | brak danych osobowych |
| chat_push_outbox.message | relation | nie | brak danych osobowych |
| chat_push_outbox.room | relation | nie | brak danych osobowych |
| chat_push_outbox.sent_at | date | nie | brak danych osobowych |
| chat_push_outbox.title | text | nie | brak danych osobowych |
| chat_push_outbox.updated | autodate | nie | brak danych osobowych |
| chat_push_outbox.url | text | nie | brak danych osobowych |
| chat_push_outbox.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_reactions.created | autodate | nie | brak danych osobowych |
| chat_reactions.emoji | text | nie | brak danych osobowych |
| chat_reactions.message | relation | nie | brak danych osobowych |
| chat_reactions.updated | autodate | nie | brak danych osobowych |
| chat_reactions.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_room_keys.created | autodate | nie | brak danych osobowych |
| chat_room_keys.created_by | text | nie | brak danych osobowych |
| chat_room_keys.epoch_root | bool | nie | brak danych osobowych |
| chat_room_keys.key_version | number | nie | brak danych osobowych |
| chat_room_keys.room | relation | nie | brak danych osobowych |
| chat_room_keys.updated | autodate | nie | brak danych osobowych |
| chat_room_keys.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_room_keys.wrapped_key | text | nie | brak danych osobowych |
| chat_room_prefs.color | text | nie | brak danych osobowych |
| chat_room_prefs.folder | text | nie | brak danych osobowych |
| chat_room_prefs.last_shared_at | date | nie | brak danych osobowych |
| chat_room_prefs.muted | bool | nie | brak danych osobowych |
| chat_room_prefs.room | relation | nie | brak danych osobowych |
| chat_room_prefs.user | relation | tak | okres pielgrzymki + 14 dni |
| chat_rooms.created | autodate | nie | brak danych osobowych |
| chat_rooms.description | text | nie | brak danych osobowych |
| chat_rooms.dm_labels | json | nie | brak danych osobowych |
| chat_rooms.dm_pair_key | text | nie | brak danych osobowych |
| chat_rooms.dm_participants | relation | nie | brak danych osobowych |
| chat_rooms.group | relation | nie | brak danych osobowych |
| chat_rooms.last_message_at | date | nie | brak danych osobowych |
| chat_rooms.name | text | tak | okres pielgrzymki + 14 dni |
| chat_rooms.pilgrimage | relation | nie | brak danych osobowych |
| chat_rooms.room_type | select | nie | brak danych osobowych |
| chat_rooms.updated | autodate | nie | brak danych osobowych |
| chat_user_keys.created | autodate | nie | brak danych osobowych |
| chat_user_keys.public_key | text | nie | brak danych osobowych |
| chat_user_keys.updated | autodate | nie | brak danych osobowych |
| chat_user_keys.user | relation | tak | okres pielgrzymki + 14 dni |
| content_imports.created | autodate | nie | brak danych osobowych |
| content_imports.imported_at | date | nie | brak danych osobowych |
| content_imports.items | number | nie | brak danych osobowych |
| content_imports.pilgrimage | relation | nie | brak danych osobowych |
| content_imports.updated | autodate | nie | brak danych osobowych |
| content_imports.version | text | nie | brak danych osobowych |
| data_requests.created | autodate | nie | brak danych osobowych |
| data_requests.due_at | date | nie | brak danych osobowych |
| data_requests.evidence_url | url | nie | brak danych osobowych |
| data_requests.kind | select | nie | brak danych osobowych |
| data_requests.notes | text | tak | okres pielgrzymki + 14 dni |
| data_requests.received_at | date | nie | brak danych osobowych |
| data_requests.status | select | nie | brak danych osobowych |
| data_requests.updated | autodate | nie | brak danych osobowych |
| data_requests.user | relation | tak | okres pielgrzymki + 14 dni |
| deletion_tokens.attempts | number | nie | brak danych osobowych |
| deletion_tokens.code_hash | text | nie | brak danych osobowych |
| deletion_tokens.confirmed | bool | nie | brak danych osobowych |
| deletion_tokens.created | autodate | nie | brak danych osobowych |
| deletion_tokens.expires_at | date | nie | brak danych osobowych |
| deletion_tokens.token_hash | text | nie | brak danych osobowych |
| deletion_tokens.updated | autodate | nie | brak danych osobowych |
| deletion_tokens.user | relation | tak | okres pielgrzymki + 14 dni |
| drive_links.created | autodate | nie | brak danych osobowych |
| drive_links.description | text | nie | brak danych osobowych |
| drive_links.groups | relation | nie | brak danych osobowych |
| drive_links.pilgrimage | relation | nie | brak danych osobowych |
| drive_links.sort_order | number | nie | brak danych osobowych |
| drive_links.updated | autodate | nie | brak danych osobowych |
| drive_links.url | text | nie | brak danych osobowych |
| email_messages.attempts | number | nie | brak danych osobowych |
| email_messages.created | autodate | nie | brak danych osobowych |
| email_messages.error | text | nie | brak danych osobowych |
| email_messages.pilgrimage | relation | nie | brak danych osobowych |
| email_messages.status | select | nie | brak danych osobowych |
| email_messages.template | text | nie | brak danych osobowych |
| email_messages.to | email | tak | 14 dni |
| email_messages.updated | autodate | nie | brak danych osobowych |
| events.address | text | tak | okres pielgrzymki + 14 dni |
| events.contact_name | text | tak | okres pielgrzymki + 14 dni |
| events.contact_phone | text | tak | okres pielgrzymki + 14 dni |
| events.contact_role | text | nie | brak danych osobowych |
| events.created | autodate | nie | brak danych osobowych |
| events.day | relation | nie | brak danych osobowych |
| events.description | text | nie | brak danych osobowych |
| events.ends_at | date | nie | brak danych osobowych |
| events.groups | relation | nie | brak danych osobowych |
| events.lat | number | nie | brak danych osobowych |
| events.lng | number | nie | brak danych osobowych |
| events.pilgrimage | relation | nie | brak danych osobowych |
| events.place_name | text | nie | brak danych osobowych |
| events.slug | text | nie | brak danych osobowych |
| events.sort_order | number | nie | brak danych osobowych |
| events.starts_at | date | nie | brak danych osobowych |
| events.tips | json | nie | brak danych osobowych |
| events.title | text | nie | brak danych osobowych |
| events.type | select | nie | brak danych osobowych |
| events.updated | autodate | nie | brak danych osobowych |
| favorites.created | autodate | nie | brak danych osobowych |
| favorites.item_id | text | nie | brak danych osobowych |
| favorites.item_type | select | nie | brak danych osobowych |
| favorites.pilgrimage | relation | nie | brak danych osobowych |
| favorites.updated | autodate | nie | brak danych osobowych |
| favorites.user | relation | tak | okres pielgrzymki + 14 dni |
| feedback.age | select | nie | brak danych osobowych |
| feedback.category | select | nie | brak danych osobowych |
| feedback.created | autodate | nie | brak danych osobowych |
| feedback.gender | select | nie | brak danych osobowych |
| feedback.message | text | nie | brak danych osobowych |
| feedback.song_slug | text | nie | brak danych osobowych |
| feedback.song_title | text | nie | brak danych osobowych |
| feedback.source | select | nie | brak danych osobowych |
| feedback.university | select | nie | brak danych osobowych |
| feedback.university_other | text | nie | brak danych osobowych |
| feedback.updated | autodate | nie | brak danych osobowych |
| feedback_settings.anonymous_enabled | bool | nie | brak danych osobowych |
| feedback_settings.created | autodate | nie | brak danych osobowych |
| feedback_settings.updated | autodate | nie | brak danych osobowych |
| groups.capacity | number | nie | brak danych osobowych |
| groups.color | text | nie | brak danych osobowych |
| groups.created | autodate | nie | brak danych osobowych |
| groups.created_by | text | nie | brak danych osobowych |
| groups.disabled_features | select | nie | brak danych osobowych |
| groups.leader_name | text | tak | okres pielgrzymki + 14 dni |
| groups.leader_participant | relation | nie | brak danych osobowych |
| groups.leader_phone | text | tak | okres pielgrzymki + 14 dni |
| groups.name | text | tak | okres pielgrzymki + 14 dni |
| groups.pilgrimage | relation | nie | brak danych osobowych |
| groups.sort_order | number | nie | brak danych osobowych |
| groups.updated | autodate | nie | brak danych osobowych |
| idempotency_keys.collection | text | nie | brak danych osobowych |
| idempotency_keys.created | autodate | nie | brak danych osobowych |
| idempotency_keys.key | text | nie | brak danych osobowych |
| idempotency_keys.owner | text | nie | brak danych osobowych |
| idempotency_keys.record_id | text | nie | brak danych osobowych |
| map_points.category | text | nie | brak danych osobowych |
| map_points.created | autodate | nie | brak danych osobowych |
| map_points.description | text | nie | brak danych osobowych |
| map_points.distance_km | number | nie | brak danych osobowych |
| map_points.icon | text | nie | brak danych osobowych |
| map_points.is_published | bool | nie | brak danych osobowych |
| map_points.lat | number | nie | brak danych osobowych |
| map_points.lng | number | nie | brak danych osobowych |
| map_points.name | text | tak | okres pielgrzymki + 14 dni |
| map_points.pilgrimage | relation | nie | brak danych osobowych |
| map_points.updated | autodate | nie | brak danych osobowych |
| map_routes.created | autodate | nie | brak danych osobowych |
| map_routes.description | text | nie | brak danych osobowych |
| map_routes.from | relation | nie | brak danych osobowych |
| map_routes.is_published | bool | nie | brak danych osobowych |
| map_routes.name | text | tak | okres pielgrzymki + 14 dni |
| map_routes.pilgrimage | relation | nie | brak danych osobowych |
| map_routes.sort_order | number | nie | brak danych osobowych |
| map_routes.to | relation | tak | okres pielgrzymki + 14 dni |
| map_routes.updated | autodate | nie | brak danych osobowych |
| news.author_name | text | nie | brak danych osobowych |
| news.author_phone | text | nie | brak danych osobowych |
| news.author_role | text | nie | brak danych osobowych |
| news.body | text | nie | brak danych osobowych |
| news.created | autodate | nie | brak danych osobowych |
| news.excerpt | text | nie | brak danych osobowych |
| news.file | file | nie | brak danych osobowych |
| news.file_url | url | nie | brak danych osobowych |
| news.image | file | nie | brak danych osobowych |
| news.image_url | url | nie | brak danych osobowych |
| news.is_published | bool | nie | brak danych osobowych |
| news.link_title | text | nie | brak danych osobowych |
| news.link_url | url | nie | brak danych osobowych |
| news.pilgrimage | relation | nie | brak danych osobowych |
| news.published_at | date | nie | brak danych osobowych |
| news.sort_order | number | nie | brak danych osobowych |
| news.title | text | nie | brak danych osobowych |
| news.updated | autodate | nie | brak danych osobowych |
| participants.address | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.birth_date | date | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.consent_at | date | nie | brak danych osobowych |
| participants.consent_custom_type | text | nie | brak danych osobowych |
| participants.consent_health | bool | nie | brak danych osobowych |
| participants.consent_image | bool | nie | brak danych osobowych |
| participants.consent_ip_hash | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.consent_processing | bool | nie | brak danych osobowych |
| participants.consent_source | select | nie | brak danych osobowych |
| participants.consent_version | text | nie | brak danych osobowych |
| participants.created | autodate | nie | brak danych osobowych |
| participants.deletion_requested_at | date | nie | brak danych osobowych |
| participants.email | email | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.emergency_contact_name | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.emergency_contact_phone | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.first_name | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.group | relation | nie | brak danych osobowych |
| participants.health_notes | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.last_name | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.military_unit | text | nie | brak danych osobowych |
| participants.notes | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.pesel | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.phone | text | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| participants.pilgrimage | relation | nie | brak danych osobowych |
| participants.position | text | nie | brak danych osobowych |
| participants.rank | text | nie | brak danych osobowych |
| participants.shirt_size | select | nie | brak danych osobowych |
| participants.status | select | nie | brak danych osobowych |
| participants.updated | autodate | nie | brak danych osobowych |
| participants.user | relation | tak | `end_date` + 14 dni (+ przesunięcie `retention_months`) |
| people.created | autodate | nie | brak danych osobowych |
| people.email | email | tak | okres pielgrzymki + 14 dni |
| people.name | text | tak | okres pielgrzymki + 14 dni |
| people.notes | text | tak | okres pielgrzymki + 14 dni |
| people.phone | text | tak | okres pielgrzymki + 14 dni |
| people.pilgrimage | relation | nie | brak danych osobowych |
| people.role | text | nie | brak danych osobowych |
| people.sort_order | number | nie | brak danych osobowych |
| people.updated | autodate | nie | brak danych osobowych |
| pilgrimage_documents.created | autodate | nie | brak danych osobowych |
| pilgrimage_documents.description | text | nie | brak danych osobowych |
| pilgrimage_documents.file | file | nie | brak danych osobowych |
| pilgrimage_documents.file_url | text | nie | brak danych osobowych |
| pilgrimage_documents.is_published | bool | nie | brak danych osobowych |
| pilgrimage_documents.name | text | tak | okres pielgrzymki + 14 dni |
| pilgrimage_documents.pilgrimage | relation | nie | brak danych osobowych |
| pilgrimage_documents.sort_order | number | nie | brak danych osobowych |
| pilgrimage_documents.updated | autodate | nie | brak danych osobowych |
| pilgrimages.capacity | number | nie | brak danych osobowych |
| pilgrimages.collect_pesel | bool | nie | brak danych osobowych |
| pilgrimages.contact_email | email | tak | okres pielgrzymki + 14 dni |
| pilgrimages.contact_name | text | tak | okres pielgrzymki + 14 dni |
| pilgrimages.contact_phone | text | tak | okres pielgrzymki + 14 dni |
| pilgrimages.created | autodate | nie | brak danych osobowych |
| pilgrimages.description | editor | nie | brak danych osobowych |
| pilgrimages.edition | number | nie | brak danych osobowych |
| pilgrimages.end_date | date | nie | brak danych osobowych |
| pilgrimages.enrollment_closes_at | date | nie | brak danych osobowych |
| pilgrimages.enrollment_open | bool | nie | brak danych osobowych |
| pilgrimages.enrollment_opens_at | date | nie | brak danych osobowych |
| pilgrimages.hero_image | file | nie | brak danych osobowych |
| pilgrimages.ical_token | text | nie | brak danych osobowych |
| pilgrimages.name | text | tak | okres pielgrzymki + 14 dni |
| pilgrimages.privacy_policy_url | url | nie | brak danych osobowych |
| pilgrimages.retention_months | number | nie | brak danych osobowych |
| pilgrimages.slug | text | nie | brak danych osobowych |
| pilgrimages.start_date | date | nie | brak danych osobowych |
| pilgrimages.status | select | nie | brak danych osobowych |
| pilgrimages.updated | autodate | nie | brak danych osobowych |
| plan_days.created | autodate | nie | brak danych osobowych |
| plan_days.date | date | nie | brak danych osobowych |
| plan_days.day_number | number | nie | brak danych osobowych |
| plan_days.is_published | bool | nie | brak danych osobowych |
| plan_days.pilgrimage | relation | nie | brak danych osobowych |
| plan_days.route | text | nie | brak danych osobowych |
| plan_days.title | text | nie | brak danych osobowych |
| plan_days.updated | autodate | nie | brak danych osobowych |
| prayers.body | editor | nie | brak danych osobowych |
| prayers.category | text | nie | brak danych osobowych |
| prayers.content_length | number | nie | brak danych osobowych |
| prayers.created | autodate | nie | brak danych osobowych |
| prayers.is_published | bool | nie | brak danych osobowych |
| prayers.pilgrimage | relation | nie | brak danych osobowych |
| prayers.search_text | text | nie | brak danych osobowych |
| prayers.slug | text | nie | brak danych osobowych |
| prayers.sort_order | number | nie | brak danych osobowych |
| prayers.subtitle | text | nie | brak danych osobowych |
| prayers.title | text | nie | brak danych osobowych |
| prayers.updated | autodate | nie | brak danych osobowych |
| push_outbox.attempts | number | nie | brak danych osobowych |
| push_outbox.body | text | nie | brak danych osobowych |
| push_outbox.created | autodate | nie | brak danych osobowych |
| push_outbox.event | relation | nie | brak danych osobowych |
| push_outbox.last_error | text | nie | brak danych osobowych |
| push_outbox.pilgrimage | relation | nie | brak danych osobowych |
| push_outbox.sent_at | date | nie | brak danych osobowych |
| push_outbox.title | text | nie | brak danych osobowych |
| push_outbox.updated | autodate | nie | brak danych osobowych |
| push_outbox.url | text | nie | brak danych osobowych |
| push_subscriptions.auth | text | tak | do wycofania subskrypcji, maks. `end_date` + 14 dni |
| push_subscriptions.consent_at | date | nie | brak danych osobowych |
| push_subscriptions.consent_version | text | nie | brak danych osobowych |
| push_subscriptions.created | autodate | nie | brak danych osobowych |
| push_subscriptions.endpoint | text | tak | do wycofania subskrypcji, maks. `end_date` + 14 dni |
| push_subscriptions.p256dh | text | tak | do wycofania subskrypcji, maks. `end_date` + 14 dni |
| push_subscriptions.pilgrimage | relation | nie | brak danych osobowych |
| push_subscriptions.updated | autodate | nie | brak danych osobowych |
| push_subscriptions.user | relation | tak | do wycofania subskrypcji, maks. `end_date` + 14 dni |
| push_subscriptions.user_agent | text | tak | do wycofania subskrypcji, maks. `end_date` + 14 dni |
| recording_categories.created | autodate | nie | brak danych osobowych |
| recording_categories.description | text | nie | brak danych osobowych |
| recording_categories.name | text | tak | okres pielgrzymki + 14 dni |
| recording_categories.pilgrimage | relation | nie | brak danych osobowych |
| recording_categories.sort_order | number | nie | brak danych osobowych |
| recording_categories.updated | autodate | nie | brak danych osobowych |
| recording_sources.created | autodate | nie | brak danych osobowych |
| recording_sources.file | file | nie | brak danych osobowych |
| recording_sources.recording | relation | nie | brak danych osobowych |
| recording_sources.updated | autodate | nie | brak danych osobowych |
| recordings.audio | file | nie | brak danych osobowych |
| recordings.category | relation | nie | brak danych osobowych |
| recordings.created | autodate | nie | brak danych osobowych |
| recordings.description | text | nie | brak danych osobowych |
| recordings.duration_s | number | nie | brak danych osobowych |
| recordings.error | text | nie | brak danych osobowych |
| recordings.size_bytes | number | nie | brak danych osobowych |
| recordings.sort_order | number | nie | brak danych osobowych |
| recordings.status | select | nie | brak danych osobowych |
| recordings.title | text | nie | brak danych osobowych |
| recordings.updated | autodate | nie | brak danych osobowych |
| retention_reports.anonymized_count | number | nie | brak danych osobowych |
| retention_reports.created | autodate | nie | brak danych osobowych |
| retention_reports.executed_at | date | nie | brak danych osobowych |
| retention_reports.executed_by | text | nie | brak danych osobowych |
| retention_reports.planned_for | date | nie | brak danych osobowych |
| retention_reports.record_count | number | nie | brak danych osobowych |
| retention_reports.scope_hash | text | nie | brak danych osobowych |
| retention_reports.scope_json | json | nie | brak danych osobowych |
| retention_reports.status | select | nie | brak danych osobowych |
| retention_reports.updated | autodate | nie | brak danych osobowych |
| security_events.count | number | nie | brak danych osobowych |
| security_events.created | autodate | nie | brak danych osobowych |
| security_events.details | text | nie | brak danych osobowych |
| security_events.email_hash | text | nie | brak danych osobowych |
| security_events.email_masked | text | nie | brak danych osobowych |
| security_events.ip_hash | text | nie | brak danych osobowych |
| security_events.occurred_at | date | nie | brak danych osobowych |
| security_events.type | select | nie | brak danych osobowych |
| security_events.updated | autodate | nie | brak danych osobowych |
| security_events.window_seconds | number | nie | brak danych osobowych |
| songs.author | text | nie | brak danych osobowych |
| songs.category | text | nie | brak danych osobowych |
| songs.content_length | number | nie | brak danych osobowych |
| songs.created | autodate | nie | brak danych osobowych |
| songs.is_published | bool | nie | brak danych osobowych |
| songs.lines | json | nie | brak danych osobowych |
| songs.pilgrimage | relation | nie | brak danych osobowych |
| songs.search_text | text | nie | brak danych osobowych |
| songs.slug | text | nie | brak danych osobowych |
| songs.sort_order | number | nie | brak danych osobowych |
| songs.tags | json | nie | brak danych osobowych |
| songs.title | text | nie | brak danych osobowych |
| songs.updated | autodate | nie | brak danych osobowych |
| songs.youtube_url | url | nie | brak danych osobowych |
| user_points.created | autodate | nie | brak danych osobowych |
| user_points.lat | number | nie | brak danych osobowych |
| user_points.lng | number | nie | brak danych osobowych |
| user_points.name | text | tak | okres pielgrzymki + 14 dni |
| user_points.note | text | nie | brak danych osobowych |
| user_points.pilgrimage | relation | nie | brak danych osobowych |
| user_points.updated | autodate | nie | brak danych osobowych |
| user_points.user | relation | tak | okres pielgrzymki + 14 dni |
| users.active_pilgrimage | relation | nie | brak danych osobowych |
| users.assigned_pilgrimage | relation | nie | brak danych osobowych |
| users.consent_marketing | bool | nie | brak danych osobowych |
| users.demo_all_pilgrimages | bool | nie | brak danych osobowych |
| users.guardian_group | relation | nie | brak danych osobowych |
| users.is_superadmin | bool | nie | brak danych osobowych |
| users.last_login_at | date | tak | okres pielgrzymki + 14 dni |
| users.phone | text | tak | okres pielgrzymki + 14 dni |
| users.role | select | nie | brak danych osobowych |

**Legenda:**

- `||--o{` — jeden-do-wielu: rekord po prawej należy do jednego rekordu po lewej (np. wiele `participants` do jednej `pilgrimages`).
- `}o--o{` — wiele-do-wielu: pole-relacja z `maxSelect > 1` (np. `events.groups`).
- Etykieta przy relacji to nazwa pola-relacji w kolekcji po prawej.
- `(systemowa)` — kolekcja wbudowana PocketBase (`_otps`, `_superusers`), nie pochodzi z migracji.
- Kolumna „Dane osobowe" wynika ze stałej `PERSONAL_FIELDS` w `scripts/gen-erd.mjs`; „Retencja" — z mapy retencji w tym samym skrypcie.
<!-- ERD:END -->


### 3.20 Kolekcje czatu (ADR-0048, ADR-0049)

| Kolekcja | Kluczowe pola | Uwagi |
| --- | --- | --- |
| `chat_rooms` | `pilgrimage`, `group`, `room_type`, `dm_participants`, `dm_pair_key`, `dm_labels`, `name`, `description`, `last_message_at` | Pokoje: pielgrzymka, grupa oraz prywatne 1-na-1 (`direct` wyłącznie dla `dm_participants`). |
| `chat_messages` | `room`, `author`, `author_name`, `body`, `type`, `reply_to`, `reply_preview`, `reply_author_name`, `mentions`, `system_kind`, `system_meta`, `attachments`, `link_urls`, `poll`, `pilgrimage`, `group`, `room_type`, `dm_participants` | Treść, odpowiedzi, wzmianki, wpisy systemowe i załączniki. Pola kontekstowe walidowane/kopiowane hookiem. |
| `chat_reactions` | `message`, `user`, `emoji` | Reakcje emoji; unikalność `(message,user,emoji)`. |
| `chat_polls` | `room`, `author`, `question`, `options`, `multi`, `closes_at` | Ankieta powiązana z wiadomością typu `poll`. |
| `chat_poll_votes` | `poll`, `user`, `option_id` | Głosy użytkowników. |
| `chat_pins` | `room`, `message`, `kind`, `title`, `body`, `map_point`, `author`, `author_name`, `expires_at`, `event_at` | Przypięcia wiadomości, ogłoszenia i przypomnienia z terminem wygasania. |
| `chat_room_prefs` | `room`, `user`, `muted`, `last_shared_at` | Preferencje użytkownika per pokój (wyciszenie powiadomień push). |
| `chat_push_outbox` | `user`, `room`, `title`, `body`, `url`, `attempts`, `last_error`, `sent_at` | Kolejka powiadomień per odbiorca; retencja 24 h (pomija wyciszone pokoje). |

Reguły dostępu i uwagi bezpieczeństwa: patrz `reguly-dostepu.md`, [ADR-0048](../adr/0048-czat-pielgrzymki.md) oraz [ADR-0049](../adr/0049-komunikacja-admin-i-rozszerzenia-czatu.md). Dostęp do pokojów pielgrzymkowych i grupowych obejmuje uczestników, opiekunów oraz organizatorów danej pielgrzymki, natomiast rozmowy `direct` są ściśle izolowane dla dwójki `dm_participants`.


## 6. Migracja z prototypu

| Prototyp (`legacy/pielgrzym-vue/src/data/`) | Kolekcja docelowa | Uwagi |
| --- | --- | --- |
| `songs.json` | `songs` | dodać `pilgrimage`, `slug`, `sort_order` |
| `prayers.json` | `prayers` | pole `sub` → `subtitle`, `text` → `body` |
| `plan.json` (`day`) | `plan_days` | string „Dzień 1: 15 sierpnia" → `date` + `day_number` |
| `plan.json` (`events[]`) | `events` | `time`/`end` ("HH:MM") → `starts_at`/`ends_at` (UTC) |
| `places.json` | `map_points` | `dist` („2,4 km") → `distance_km` (liczba) |
| `chords.json` | **nie migrujemy** | zostaje w bundlu klienta (format `svguitar`) |
| `localStorage: pielgrzym:points` | `user_points` | wymaga logowania; przewidzieć import po pierwszym logowaniu |
| `localStorage: pielgrzym:favs` | `favorites` | jak wyżej |

**Wersjonowanie cache u klienta:** klucze `localStorage` z prototypu (`pielgrzym:*`)
należy uznać za niekompatybilne z nową strukturą i **usunąć przy pierwszym starcie
nowej aplikacji** (jednorazowa migracja w `apps/web`). Szczegóły w zadaniu `F-06`.

## 7. Pytania otwarte (do rozstrzygnięcia w zadaniach)

| # | Pytanie | Zadanie | Wpływ |
| --- | --- | --- | --- |
| 1 | Czy struktura `lines` w pieśniach ma zostać JSON-em, czy osobną kolekcją `song_lines`? | `B-06` | JSON wybrany świadomie; zmiana tylko jeśli zajdzie potrzeba filtrowania po wersach |
| 2 | Czy `favorites.item_id` ma być walidowane po stronie bazy (brak FK)? | `B-10` | Integralność na razie w aplikacji |
| 3 | Czy potrzebujemy kolekcji `news`/aktualności, czy wystarczy pole na pielgrzymce? | `B-12` | Wpływa na ekran `/aktualnosci` |
| 4 | Czy `access_logs` ma obejmować też eksport plików? | `R-09` | Tak — `action = export_participants` |
| 5 | Dokładna składnia reguł PocketBase dla `@request.auth.id = ""` | `B-06` | Wymaga testu integracyjnego |
| 8 | **Rozstrzygnięte (Z-12):** `access_logs` używa pola `user` (nie `actor`) i akcji w konwencji snake_case. Rejestr rozszerzono o akcje panelu i pole `details`; kontrakt z E3-12 obowiązuje w tej postaci | `E3-12` | Jeden rejestr dostępu dla listy uczestników i operacji organizatora |
| 9 | **Konflikt do rozstrzygnięcia:** kolekcja `consents` — epik E2 (zadanie `F-10`) wspomina osobną kolekcję zgód, a ten dokument (§ 3.4) i `rodo.md` § 4 trzymają zgody jako **pola** w `participants`. **Wiążące są pola** — nie tworzymy drugiej kolekcji (duplikacja podstawy prawnej to ryzyko RODO) | `F-10` | Wymaga korekty E2 |
| 10 | Wartości `events.type` — ten dokument (§ 3.8) i E1/`B-04` używają wartości angielskich (`departure`, `mass`…), a E2/`F-03` wartości polskich. **Wiążące są wartości angielskie** (kod po angielsku, AGENTS.md § 2.5); tłumaczenie na etykiety polskie należy do warstwy i18n | `F-03` | Wymaga korekty E2 |
| 11 | Dostęp organizatora do pielgrzymek — § 4 daje roli `admin` dostęp do **wszystkich** pielgrzymek, a § 3.1 mówi o „swoich". Model **nie ma** relacji przypisania organizatora do pielgrzymki. Przy jednym organizatorze jest to bez znaczenia, ale przy wielu wymaga decyzji i nowego ADR-a | nowy ADR | Świadoma luka: dopóki nie ma relacji, każdy `admin` widzi wszystko |
| 6 | Czy feed ICS ma być publiczny z tokenem, czy wymagać sesji? | `C-01` | Wybrano token — kalendarze w telefonach nie obsługują OTP; token musi być rotowalny |
| 7 | Czy powiadomienia push wchodzą do MVP? | `C-03` | Wymaga ADR-0012 i zgody użytkownika; iOS ma ograniczone wsparcie |
