# ADR-0014: Kontrakt warstwy danych (`packages/shared` + `packages/api-client`)

- **Status:** Zatwierdzony
- **Data:** 2026-10-22
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `packages/shared`, `packages/api-client`, `apps/web/src`, `apps/admin/src`
- **Realizuje:** [ADR-0001](0001-monorepo-npm-workspaces.md) (podział `apps/` i `packages/`), [ADR-0002](0002-backend-pocketbase.md) (model danych), [ADR-0005](0005-pwa-offline-first.md) (cache i stale-while-revalidate), [ADR-0006](0006-strategia-testow.md) (TDD dla logiki domenowej), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) (minimalizacja, zakaz cache'owania danych osobowych)
- **Blokuje implementację:** zadanie `F-04` (epik E2), wraz z `F-03` i `F-06`

## Kontekst

Prototyp ma 18-liniową warstwę sieciową (`legacy/pielgrzym-vue/src/api.js`):
`AbortController` z limitem 2500 ms, rzucanie wyjątku przy braku `VITE_API_URL`
i połykanie błędów przez `Promise.allSettled` (`src/stores/library.js:50`) —
brak stanu błędu, brak logu, brak retry. W produkcji build nigdy nic nie
odświeżał, a nikt się o tym nie dowiadał (audyt poz. 8).

Projekt ma **dwie aplikacje** (pielgrzym i panel organizatora) i jeden backend.
Bez ustalonego kontraktu warstwy danych każda aplikacja zapisuje własny
`fetch`, własne mapowanie pól i własną obsługę błędów. Skutki są znane:

1. **Trzy kopie typu `Pilgrimage`** rozjeżdżające się przy każdej zmianie schema
   (ADR-0001, „Kontekst").
2. **Rozjazd nazw pól.** Baza używa `snake_case` (`starts_at`, `is_published`,
   `day_number`), a kod TypeScript — `camelCase`. W obecnym kodzie (`packages/shared/src/validation.ts`)
   schematy zod opisują model **domenowy** (`startsAt`, `isPublished`), a
   `packages/api-client/src/repositories.ts` podstawia pod nie **surowe rekordy
   PocketBase**. `safeParse` kończy się błędem, `decode()` po cichu odrzuca
   rekord, a repozytorium zwraca dane z cache zamiast danych z serwera. To jest
   ciche, niezauważalne pogorszenie — dokładnie ten rodzaj awarii, który ADR-0006
   opisuje jako najdroższy.
3. **Wyjątki w UI.** Model „obsługa błędu przez `try/catch` w komponencie” daje
   komponentom różne komunikaty dla tego samego błędu i puste ekrany, gdy wyjątek
   umknie.
4. **Cache bez granic.** ADR-0005 wymaga, żeby dane osobowe **nigdy** nie trafiły
   do cache. Bez spisanego kontraktu „co jest cache'owalne" każde repozytorium
   podejmuje tę decyzję samodzielnie — czyli ryzyko, że dane osobowe wylądują
   w `localStorage` telefonu pielgrzyma.

Dlatego kontrakt warstwy danych musi być spisany **przed** implementacją `F-04`
(AGENTS.md § 10.1 — decyzja dotyczy kontraktu między modułami), a nie wynikać
z napisanych już repozytoriów.

## Decyzja

**Przyjmujemy kontrakt warstwy danych w czterech częściach: `packages/shared`
jako jedyne miejsce typów, walidacji i mapowania; `packages/api-client` jako
jedyny dostęp do sieci, oparty na własnym kliencie HTTP (nie na SDK PocketBase);
typ `Result<T>` zamiast wyjątków na granicy UI; oraz jawną listę danych
cache'owalnych, z wykluczeniem wszystkich danych osobowych.**

### 1. Podział odpowiedzialności

| Pakiet | Zawartość | Czego **nie** zawiera |
| --- | --- | --- |
| `packages/shared` | typy domenowe, stałe, walidacja zod, **mapowanie** rekordów → modele, maskowanie danych | Vue, Vuetify, Pinia, fetch, logiki sieciowej |
| `packages/api-client` | klient HTTP, repozytoria per kolekcja, cache (stale-while-revalidate), obsługa tokenu | Vue, logiki UI, typów domenowych definiowanych po raz drugi |
| `apps/web`, `apps/admin` | widoki, store'y Pinia, komponenty | `fetch(...)`, `pb.collection(...)`, własnych typów domenowych |

Zależności są jednokierunkowe: `apps/*` → `packages/api-client` → `packages/shared`.
`packages/shared` nie zależy od `packages/api-client` (ADR-0001 pkt 1 i 2).
`packages/shared` **nie importuje** niczego z `apps/*`.

### 2. Źródło prawdy typów

1. **`docs/architecture/model-danych.md` jest źródłem prawdy** dla nazw kolekcji,
   nazw pól, typów w bazie i reguł dostępu. Zmiana modelu danych zaczyna się tam
   i wymaga migracji — nie odwrotnie.
2. `packages/shared/src/types/` odwzorowuje model danych typami TypeScript.
   Nazwa pola w TS to `camelCase`; nazwa pola w bazie to `snake_case`.
3. Rozjazd modelu i typów to **błąd**, nie dozwolona elastyczność: model jest
   aktualizowany razem z migracją, a typ razem z modelem.
4. Wartości słownikowe (`select`) trzymamy po angielsku w bazie i w typach
   (`'departure'`, `'mass'`, `'pending'`), a etykiety polskie żyją wyłącznie
   w warstwie i18n (model-danych § 7 pkt 10). Jedno miejsce, jeden język.
5. Kolekcja `consents` **nie powstaje** — zgody są polami w `participants`
   (model-danych § 7 pkt 9). Duplikacja podstawy prawnej byłaby ryzykiem RODO.

### 3. Konwencja nazw kolekcji

1. Kolekcje: `snake_case`, liczba mnoga, po angielsku (`plan_days`, `map_points`,
   `access_logs`). Pola: `snake_case`, po angielsku (model-danych § 1 pkt 2).
2. **Jedno miejsce w kodzie zawiera nazwy kolekcji:** stała `COLLECTIONS`
   w `packages/shared/src/constants/collections.ts`. Repozytorium nie wpisuje
   nazwy kolekcji jako literału — bierze ją z `COLLECTIONS`. Zmiana nazwy
   kolekcji w migracji to jedna linia w tej stałej, a nie przegląd całego kodu.
3. Nazwy kolekcji w kodzie są zawsze zgodne z `model-danych.md`; rozjazd
   zatrzymuje build (typ `COLLECTIONS` jest `as const`, a repozytoria używają
   jego kluczy).

### 4. Mapowanie `snake_case` → `camelCase`

1. **Surowy rekord z API to `unknown`.** Żadnego `as`, żadnego `any`
   (AGENTS.md § 8.2).
2. **Schemat zod opisuje surowy rekord** (pola `snake_case`), nie model domenowy.
   Schemat formularza jest **osobny od** schematu rekordu.
3. **Mapowanie jest jawne i pisane ręcznie**, per kolekcja, w
   `packages/shared/src/mappers/` (to już wynika z `F-03`). Sygnatura:
   `toX(record: unknown): Result<X>`:
   - `schema.safeParse(record)` → przy błędzie `ok: false, kind: 'validation'`,
   - przy sukcesie budowa modelu domenowego (konwersje jednostek i formatów są
     tutaj i tylko tutaj: `distance_km` → `distanceKm` jako liczba, `starts_at` +
     `date` → `startAt` w ISO UTC),
   - **nigdy** nie rzuca wyjątku.
4. **Brak automatycznej konwersji nazw pól** (refleksja, `camelcase-keys`):
   automatyczna konwersja zamienia literówkę w nazwie pola w ciche `undefined`
   w produkcji. Jawne mapowanie jest dłuższe o kilka linii, ale każda linia jest
   pokryta testem.
5. **Testy maperów są obowiązkowe** dla danych poprawnych i niepoprawnych
   (ADR-0006 pkt 1, `F-03`): rekord bez współrzędnych daje `null`, nie `NaN`;
   `toSong({})` zwraca `ok: false` i **nie** rzuca.

### 5. Wersjonowanie typów i cache

1. `CACHE_SCHEMA_VERSION` (`packages/shared/src/constants/limits.ts`) jest
   jedynym numerem wersji modelu danych w cache. **Każda zmiana kształtu
   modelu domenowego podbija tę wartość** i starszy cache jest odrzucany.
2. Klucz cache ma postać `ordynariat:cache:v<CACHE_SCHEMA_VERSION>:<kolekcja>:<zakres>`
   — wersja jest **w kluczu**, więc podbicie wersji czyści stare wpisy automatycznie.
3. Wpis cache ma kształt `{ data, updatedAt }` i **wygasa**: treść pielgrzymki
   ma TTL 7 dni (`F-17`), po czym odświeżenie z API jest wymuszane.
4. Brak `localStorage` (tryb prywatny, wyłączone dane) = **brak cache**, aplikacja
   działa dalej w trybie tylko sieciowym. Błąd zapisu do `localStorage` nie może
   przerwać operacji.
5. Cache jest **wyłącznie w `localStorage`**. Nie IndexedDB (ADR-0005 pkt 4
   rezerwuje IndexedDB dla kolejki zapisów offline, `P-04`).

### 6. Cache — co wolno, a co nie

**Cache'owalne** (treść pielgrzymki, dane nieosobowe):

`pilgrimages`, `plan_days`, `events`, `songs`, `prayers`, `map_points`, `news`,
`documents`, `contact_persons`, `groups`.

**Nigdy nie cache'owane** (dane osobowe, uwierzytelnianie, zgody):

`participants`, `users`, `consents` (pola w `participants`), `user_points`,
`favorites`, `push_subscriptions`, `access_logs`, `email_messages`, token sesji,
kody OTP, odpowiedzi `request-otp` i `auth-with-otp`.

Zasady:

1. **Decyzja o cache jest właściwością repozytorium**, nie wywołującego go
   komponentu: repozytorium danych osobowych **nie** używa `staleWhileRevalidate`
   w ogóle. UI nie decyduje, co trafia do `localStorage`.
2. **Service worker:** `NetworkOnly` dla uwierzytelniania, zapisów i wszystkiego,
   co dotyczy danych osobowych (ADR-0005 pkt 2). Zapis w cache jest **jawny** —
   żadnej reguły „cache wszystko z /api/collections/".
3. **Test pilnuje granicy.** Test kontraktowy w `packages/api-client` sprawdza,
   że żadne repozytorium danych osobowych nie zapisuje niczego do `localStorage`,
   a klucze cache dla treści nie zawierają nazw kolekcji z listy „nigdy".
4. Wypisanie danych osobowych z telefonu (wylogowanie, „usuń konto") czyści
   **wszystkie** wpisy `ordynariat:cache:*` — także te z innych pielgrzymek.

### 7. Kontrakt wyniku: `Result<T>`, bez wyjątków do UI

1. `Result<T> = { ok: true; data: T } | { ok: false; error: AppError }`.
2. `AppError.kind ∈ { network, timeout, unauthorized, forbidden, validation, server, unknown }`,
   plus `message` (klucz i18n, nie gotowe zdanie), `status?`, `retryable`,
   `details?` (`{ path, messageKey }`).
3. **Warstwa danych nigdy nie rzuca wyjątku do UI.** Każda metoda repozytorium
   zwraca `Promise<Result<T>>`. Wyjątek może powstać wyłącznie wewnątrz warstwy
   danych i jest w niej zamieniany na `Result`.
4. Mapowanie HTTP → `kind`: `401` → `unauthorized` (wywołuje `onUnauthorized`),
   `403` → `forbidden`, `404` → `server` z `status: 404`, `400`/`422` →
   `validation` z `details`, przekroczony limit czasu → `timeout`, reszta →
   `server`/`unknown`.
5. `401` w locie obsługuje **F-08** (wylogowanie i powrót do ekranu logowania) —
   to jedyne miejsce, w którym warstwa danych woła callback do UI.

### 8. Limit czasu i retry

1. **Timeout 3000 ms** (`API_TIMEOUT_MS`, ADR-0005 pkt 2 i AGENTS.md § 8.4),
   realizowany przez `AbortController`; `AbortError` → `kind: 'timeout'`,
   `retryable: true`.
2. **Retry: maksymalnie 2 ponowienia**, backoff 300 ms i 900 ms z losowym
   jitterem ±20%, wyłącznie dla metod `GET`/`HEAD` i dla statusów `429`, `500`,
   `502`, `503`, `504` oraz błędów sieci.
3. **`POST`/`PATCH`/`DELETE` nigdy nie są ponawiane automatycznie** — ryzyko
   duplikatu zapisu. Wyjątek: kolejka zapisów offline (`P-04`), która używa
   klucza idempotencji.
4. Każde żądanie ma obsługę błędu; brak żądania bez limitu czasu.

### 9. Własny klient HTTP — bez SDK PocketBase

**Nie używamy SDK PocketBase (`pocketbase`) ani żadnego innego klienta HTTP.**
`packages/api-client/src/http.ts` opiera się na `fetch` + `AbortController`, a klient
rekorordów na endpointach REST `/api/collections/{collection}/records`.

Powody:

1. **SDK rzuca wyjątki** i ma własny model błędów — to psuje kontrakt
   „brak wyjątków w UI" (§ 7) i zmusza do pisania adapterów.
2. **SDK nie zna naszej polityki cache i retry** (§ 5, § 8) — musielibyśmy
   obchodzić je własnym kodem, a mimo to płacić za zależność.
3. **SDK w obu bundlach** to dodatkowy kod w telefonie pielgrzyma, którego budżet
   jest ograniczony do 250 kB gzip initial (ADR-0005 pkt 7).
4. **Kontrakt API i tak jest spisany** w `model-danych.md`, a format odpowiedzi
   PocketBase jest prosty i stabilny (`items`, `page`, `perPage`, `totalItems`).
5. Zasada: **nazwy kolekcji pochodzą z `COLLECTIONS`** i z dokumentacji modelu —
   nigdy z „magicznych" literałów rozproszonych po aplikacjach.

Konsekwencja praktyczna: zmiana sposobu komunikacji z backendem oznacza zmianę
`packages/api-client`, a nie wszystkich aplikacji.

### 10. Autoryzacja i logowanie

1. **Autoryzacja jest w bazie.** Reguły PocketBase (`user = @request.auth.id`,
   `pilgrimage.status = "published"`) są jedynym miejscem decyzji o dostępie
   (ADR-0010 pkt 6, model-danych § 4). Klient nie implementuje własnej autoryzacji
   i nie „dopina" filtrów poza `pilgrimage` w zapytaniach.
2. **Brak logowania danych osobowych.** Klient nie zapisuje do konsoli e-maili,
   numerów telefonu, kodów OTP ani treści odpowiedzi zawierających dane osobowe.
   Adresy e-mail w logach są maskowane (`maskEmail` z `packages/shared`).
3. Token sesji leży w `localStorage` pod kluczem `ordynariat:auth`, w kształcie
   `{ token, model, expiresAt }`, **zwalidowanym zod przy odczycie** — uszkodzony
   wpis jest kasowany, a nie wywala aplikację. To świadomy dług techniczny
   opisany w `rodo.md` § 7.1.
4. `VITE_PB_URL` pusty = klient w trybie „tylko cache”, a próba sieci zwraca
   `AppError { kind: 'network', message: 'api.notConfigured' }` — **nie** cicha
   awaria i nie wyjątek.

### 11. Testy kontraktu

1. Każda metoda repozytorium ma **co najmniej jeden test przypadku błędu**
   (kryterium akceptacji `F-04`).
2. Mapery w `packages/shared` mają testy dla danych poprawnych i niepoprawnych;
   próg pokrycia `packages/shared` to 70% linii (ADR-0006 pkt 6).
3. Testy http: timeout → dokładnie 3 wywołania sieci (1 + 2 ponowienia);
   `500` przy `GET` → ponowienie i finalnie `server` z `retryable: true`;
   `POST` z `500` → `server` bez ponowień.
4. Test kontraktowy z MSW: odpowiedź `request-otp` dla adresu istniejącego
   i nieistniejącego ma **identyczny kształt** — brak enumeracji kont po stronie
   klienta (ADR-0003 pkt 6).
5. W `apps/web/src` i `apps/admin/src` nie ma ani jednego wywołania `fetch(` ani
   `pb.collection(` — sprawdzane w przeglądzie kodu i skryptem w CI.

## Konsekwencje

### Pozytywne

- Jedno miejsce prawdy dla typów — trzy kopie `Pilgrimage` nie powstaną.
- Błąd zawsze wygląda tak samo w UI: jeden typ `AppError`, jeden zestaw komunikatów.
- Dane osobowe **z definicji** nie trafiają do cache — reguła jest w kontrakcie,
  a nie w pamięci autora danego repozytorium.
- Zmiana kontraktu API dotyka jednej paczki, a nie dwóch aplikacji.
- Brak zależności od SDK PocketBase — mniej kodu w telefonie pielgrzyma.

### Negatywne / koszty

- **Ręczne mapowanie jest powtarzalne.** Każda kolekcja to jeden plik mapera
  i test — więcej kodu niż automatyczna konwersja nazw pól. To cena za
  wykrywalność literówek.
- **Wersjonowanie cache wymaga pilnowania.** Ktoś musi podnieść
  `CACHE_SCHEMA_VERSION` przy złamaniu zmianie modelu. Bez tego użytkownik
  zobaczy stary kształt danych. Mitygacja: wersja w kluczu cache + test, że
  stary klucz nie jest czytany.
- **Własny klient HTTP to nasz kod do utrzymania** — timeout, retry, mapowanie
  statusów, obsługa `401`. To kilkadziesiąt linii, ale są nasze.
- **`Result<T>` jest mniej wygodny niż `throw`** — kod pisze się dłużej
  (`if (!result.ok) return ...`). To cena za brak pustych ekranów w terenie.
- Cache w `localStorage` ma limit rozmiaru i jest wspólny dla całej domeny —
  przy dużej pielgrzymce zawartość planu musi mieć rozsądny rozmiar.

### Neutralne

- Nazwy pól różnią się między bazą a TS (`starts_at` / `startsAt`) — to świadoma
  granica: baza mówi w swoim języku, kod w swoim, maper tłumaczy.
- Stary protokół (`legacy/pielgrzym-vue`) ma własną warstwę sieciową — pozostaje
  nietknięty do zakończenia migracji (ADR-0001, „Neutralne”).
- `Result<T>` nie jest generycznym „obsługa błędów" — ma stałą, zamkniętą listę
  `kind`, którą UI musi obsłużyć. Nowy `kind` to zmiana kontraktu i przegląd UI.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **SDK PocketBase (`pocketbase`)** | Rzuca wyjątki (łamie § 7), nie zna naszego cache i retry, wchodzi do obu bundłów. Wyjątek: `apps/push-worker` **używa** SDK, bo tam potrzebny jest zapis wielu rekordów w tle, nie warstwa UI — ale to inna warstwa, poza tym kontraktem. |
| **Axios** | Dodatkowa zależność w obu bundlach; `fetch` + `AbortController` wystarcza w przeglądarkach, które wspieramy (i daje natywny limit czasu). |
| **TanStack Query / SWR** | Własny model cache i własne reguły invalidacji, które kolidują z `stale-while-revalidate` z ADR-0005 i cache w `localStorage`. Do rozważenia dopiero przy potrzebie selektywnej invalidacji w wielu aplikacjach — **nowy ADR**. |
| **Redux Toolkit Query** | Ciężki, wciąga Redux, zmienia architekturę store'ów Pinia. |
| **GraphQL** | Wymagałby osobnego serwera i duplikacji schematu, którym już jest `model-danych.md`. PocketBase jest REST. |
| **Automatyczna konwersja `snake_case` → `camelCase`** (refleksja, `camelcase-keys`) | Zamienia literówkę w nazwie pola w ciche `undefined` w produkcji. Jawne mapery + testy są dłuższe, ale wykrywają błąd w momencie zmiany, nie w terenie. |
| **Generowanie typów ze schematu bazy** | Wymagałoby generatora i snapshotu schema w repozytorium — dwa źródła prawdy zamiast jednego. Do rozważenia, gdy liczba migracji i kolekcji znacząco wzrośnie — **nowy ADR**. |
| **Własny klient HTTP w każdej aplikacji** | Dwie implementacje timeoutu, retry i obsługi błędów = dwa miejsca do poprawki i podwójny test. |
| **Wyjątki rzucane z warstwy danych** | Pusty ekran w terenie, gdy wyjątek umknie, i niespójne komunikaty. To dokładnie ta awaria, którą opisuje audyt poz. 8. |
| **Cache odpowiedzi z danymi osobowymi „na czytanie offline"** | Dane osobowe na urządzeniu, które użytkownik może zgubić; telefon w kieszeni to nie miejsce na listę uczestników (ADR-0010 pkt 2). |

## Powiązane

- [ADR-0001](0001-monorepo-npm-workspaces.md) — podział `apps/` i `packages/`, reguła „`packages/*` nie zależą od `apps/*`"
- [ADR-0002](0002-backend-pocketbase.md) — PocketBase, REST, model danych
- [ADR-0003](0003-auth-email-otp.md) — brak haseł, brak enumeracji kont, token sesji
- [ADR-0005](0005-pwa-offline-first.md) — stale-while-revalidate, `NetworkOnly` dla danych osobowych, budżet bundla
- [ADR-0006](0006-strategia-testow.md) — TDD dla logiki domenowej, testy kontraktowe z MSW
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — minimalizacja, brak cache'owania danych osobowych, maskowanie w logach
- [ADR-0013](0013-dostawca-kafelkow-mapy.md) — typ `MapPoint` i wspólny dostawca kafelków
- Dokumentacja: [`docs/architecture/model-danych.md`](../architecture/model-danych.md) (źródło prawdy typów, § 1 pkt 2 i § 7 pkt 9–10), [`docs/architecture/rodo.md`](../architecture/rodo.md) § 7.1 (dług techniczny: token w `localStorage`)
- Weryfikacja: [`docs/recon/01-frontend-audit.md`](../recon/01-frontend-audit.md) poz. 5, 6, 8
- Issues: `F-03` (`packages/shared`), `F-04` (`packages/api-client`), `F-06` (cache), `F-07` (obsługa `401`), `F-08` (wylogowanie), `P-04` (kolejka zapisów offline), `B-04`/`B-06` (reguły dostępu w bazie), `T-01`..`T-18` (testy)
