# API — kontrakt HTTP (PocketBase 0.40.5)

> **Źródło prawdy dla nazw kolekcji i pól:** [`model-danych.md`](model-danych.md) § 3
> (kolekcje) i migracje w `apps/api/migrations/`.
> Ten dokument opisuje **wyłącznie kontrakt HTTP** — nie duplikuje opisów pól.
> Przykłady `curl` w tym dokumencie są **wykonywane w CI** przeciwko harnessowi
> testowemu (`node scripts/extract-api-examples.mjs` +
> `tests/integration/docs/api-examples.test.mjs`).
> Dokumentacja API jest **jedynym** miejscem z przykładami `curl` — gdzie indziej linkujemy tutaj.

Wszystkie dane w przykładach są fikcyjne (`example.com`, AGENTS.md § 5).
`$TOKEN` to zmienna środowiskowa z tokenem — nigdy nie wklejamy prawdziwego tokenu do repo.
Jak zdobyć token, opisuje § 2 i § 4 (skrót: `request-otp` → kod z e-maila → `auth-with-otp`).

Bazowy adres lokalny: `http://127.0.0.1:8090` (dalej `$BASE`).

## 1. Konwencje PocketBase

### 1.1 Paginacja

Odpowiedź listy ma kształt `{ page, perPage, totalItems, totalPages, items }`.

| Parametr | Znaczenie | Wartość |
| --- | --- | --- |
| `page` | numer strony (od 1) | domyślnie 1 |
| `perPage` | rozmiar strony | limit serwera **500**, nasz limit aplikacyjny **100** |
| `skipTotal` | `skipTotal=1` pomija liczenie `totalItems` (szybsze przy dużych zbiorach) | domyślnie 0 |

Klient (`packages/api-client`) ustawia `perPage` per kolekcja
(`DEFAULT_PER_PAGE` w `packages/shared/src/constants.ts`, np. `songs: 200` —
serwer i tak ucina do 500). Nigdy nie prosimy o więcej niż 100 na stronę z UI;
większe paczki (np. pełny eksport, `repositories.ts:440`) pobiera wyłącznie kod
narzędziowy, stronicując w pętli.

### 1.2 Sortowanie

`sort=-created` (malejąco), `sort=day_number,starts_at` (rosnąco, wiele pól).
Minus = malejąco. Sortujemy po polach z indeksem (`starts_at`, `created`), nie po tekście.

### 1.3 Filtrowanie (`filter`)

Operatory: `=`, `!=`, `~` (zawiera, case-insensitive), `?=` (jak `~`, ale dla pól
relacyjnych i select — dopasowuje jeden z wielu), `>=`, `<=`. Łączenie: `&&`, `||`;
grupowanie nawiasami. Wartości tekstowe w cudzysłowach; w URL kodujemy je
(`"` → `%22`, spacja → `%20`).

Filtr po pielgrzymce (obowiązkowy przy listach panelu — patrz § 8):

```bash
# api-example: participants-list-filtered
# expected: 200
# Lista uczestników jednej pielgrzymki (reguła serwera i tak odcina cudze dane).
curl -sS "$BASE/api/collections/participants/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&sort=last_name%2Cfirst_name&perPage=50" \
  --oauth2-bearer "$TOKEN"
```

Filtr tekstowy po pieśniach (szukajka w śpiewniku):

```bash
# api-example: songs-list-filtered
# expected: 200
# Szukanie pieśni po fragmencie tytułu w obrębie pielgrzymki.
curl -sS "$BASE/api/collections/songs/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22%20%26%26%20title~%22Maryja%22&perPage=50" \
  --oauth2-bearer "$TOKEN"
```

### 1.4 Relacje (`expand`), wybór pól (`fields`)

`expand=pilgrimage,group` dołącza powiązane rekordy do `response.expand`.
**Uwaga:** `expand` respektuje reguły widoku — jeśli nie wolno Ci zobaczyć
powiązanego rekordu, `expand` go nie zwróci (dostaniesz rekord bez rozwinięcia,
a nie błąd). `fields=id,title,slug` ogranicza odpowiedź do wybranych pól
(mniej bajtów na słabym zasięgu w terenie).

### 1.5 Uwierzytelnianie

Nagłówek `Authorization: <token>` (token z `auth-with-otp` albo `auth-refresh`).
**Nigdy nie wysyłamy tokenu w parametrze zapytania** dla wywołań API (trafia do
historii przeglądarki - R-05). Jedyny wyjątek to pliki pól `protected: true`
(czat, dokumenty, aktualności): `<img>`/PDF nie potrafią wysłać nagłówka
`Authorization`, więc `buildFileUrl` dokłada `?token=`. Caddy usuwa query
string z logów, a `Referrer-Policy: strict-origin-when-cross-origin` ogranicza
wyciek do obcych originów. Token użytkownika żyje 30 dni
(`authToken.duration`), kod OTP 15 minut.

### 1.6 Limity (`429` + `Retry-After`)

Po przekroczeniu limitu serwer zwraca `429` z nagłówkiem `Retry-After: <sekundy>`.
Klient **musi** odczekać podany czas i ponowić raz (tak robi `packages/api-client`:
ponawiamy tylko `429`/`5xx`, z backoffem 300/900 ms ±20% jitter).
Limity OTP opisuje § 4 i [`auth-kontrakt.md`](auth-kontrakt.md).

## 2. Tabela endpointów — kolekcje

Konwencja ścieżek (wbudowane API PocketBase, żadnych własnych CRUD):

- lista: `GET /api/collections/<kolekcja>/records`
- podgląd: `GET /api/collections/<kolekcja>/records/<id>`
- utworzenie: `POST /api/collections/<kolekcja>/records`
- aktualizacja: `PATCH /api/collections/<kolekcja>/records/<id>`
- usunięcie: `DELETE /api/collections/<kolekcja>/records/<id>`

| Kolekcja | list / view | create | update / delete | Reguła w skrócie |
| --- | --- | --- | --- | --- |
| `users` | własny rekord | otwarta (rejestracja) | własny rekord lub admin | roli `role` nie zmienia sam użytkownik |
| `pilgrimages` | `published` publicznie, admin wszystko | admin | admin | treść publiczna tylko opublikowana |
| `groups` | pielgrzymka `published`, admin wszystko | admin | admin | jak wyżej |
| `participants` | własny rekord lub admin | zalogowany dla siebie / anonim przy otwartych zapisach / admin | właściciel (dane kontaktowe, nie `cancelled`) / admin | zapis tylko przy otwartych zapisach; `user` = zalogowany albo puste |
| `songs` | opublikowana pieśń opublikowanej pielgrzymki | admin | admin | `is_published = true` i `pilgrimage.status = "published"` |
| `prayers` | jak `songs` | admin | admin | jak wyżej |
| `plan_days` | jak `songs` | admin | admin | jak wyżej |
| `events` | pielgrzymka `published` i dzień `is_published` | admin | admin | warunek idzie przez relację `day` |
| `map_points` | jak `songs` | admin | admin | jak `songs` |
| `map_routes` | jak `songs` | admin | admin | trasa łączy 2 punkty tej samej pielgrzymki (ADR-0037) |
| `user_points` | wyłącznie właściciel | właściciel | właściciel | `user = @request.auth.id` wszędzie |
| `favorites` | wyłącznie właściciel | właściciel | właściciel | jak wyżej (polimorficzne `item_type`/`item_id`) |
| `push_subscriptions` | wyłącznie właściciel | właściciel | właściciel | organizator nie widzi subskrypcji |
| `access_logs` | admin | tylko backend (hook) | zakaz edycji i usuwania | rejestr dostępu, retencja 12 mies. |
| `email_messages` | admin | tylko backend (hook) | admin | diagnostyka wysyłki, **bez kodów OTP** |
| `data_requests` | admin; właściciel widzi własny wniosek | tylko backend (hook) | admin | wniosek o usunięcie danych, termin `due_at` |
| `deletion_tokens` | tylko superuser | tylko backend (hook) | tylko superuser | jednorazowe tokeny potwierdzające usunięcie; wyłącznie hashe |
| `retention_reports` | admin | tylko backend (cron) | admin | raport retencji; `scope_json` bez danych osobowych |
| `security_events` | admin | tylko backend (hook) | zakaz edycji i usuwania | zdarzenia bezpieczeństwa; e-mail maskowany i hash |
| `content_imports` | tylko superuser | tylko backend (importer) | tylko superuser | znacznik wersji importu treści per pielgrzymka |
| `feedback` | admin | publiczne (anonimowe) | admin | źródło, kategoria, treść i opcjonalne dane; **bez** `user` i `pilgrimage` |
| `feedback_settings` | publiczne | admin | admin | pojedynczy rekord `anonymous_enabled`; brak rekordu = opinia wyłączona |

## 3. Endpointy specjalne

### 3.1 `POST /api/collections/users/request-otp`

Pierwszy krok logowania. Hook zakłada konto (`role = "user"`), jeśli adres nie istnieje.

Wejście: `{ "email": "jan.kowalski@example.com" }` (obiekt JSON, jedno pole).
Wyjście: `{ "otpId": "<id_rekordu_w__otps>" }` — sam kod trafia **wyłącznie** e-mailem.

```bash
# api-example: request-otp
# expected: 200
# Prośba o kod. Odpowiedź zawiera TYLKO otpId — kodu szukamy w skrzynce e-mail.
curl -sS -X POST "$BASE/api/collections/users/request-otp" \
  -H "Content-Type: application/json" \
  -d '{"email": "jan.kowalski@example.com"}'
```

Zachowanie brzegowe (R-09): **identyczna odpowiedź dla znanego i nieznanego adresu**
(brak enumeracji kont — po odpowiedzi nie da się poznać, czy konto istniało):

```bash
# api-example: request-otp-unknown
# expected: 200
# Ten adres nie istnieje w bazie — odpowiedź i tak wygląda identycznie (otpId).
curl -sS -X POST "$BASE/api/collections/users/request-otp" \
  -H "Content-Type: application/json" \
  -d '{"email": "nieznany-czytelnik@example.com"}'
```

Niepoprawny adres → `400`:

```bash
# api-example: request-otp-invalid
# expected: 400
curl -sS -X POST "$BASE/api/collections/users/request-otp" \
  -H "Content-Type: application/json" \
  -d '{"email": "nie-email"}'
```

Kody błędów: `200` (zawsze przy poprawnym e-mailu, nawet nieistniejącym),
`400` (zły format e-maila), `429` (cooldown 60 s albo limit 5/godz. na adres —
komunikat po polsku mówi, żeby użyć kodu z poprzedniej wiadomości).

### 3.2 `POST /api/collections/users/auth-with-otp`

Drugi krok logowania. Wejście: `{ "otpId": "<z request-otp>", "password": "<6 cyfr z e-maila>" }`
(pole nazywa się `password`, bo wbudowany mechanizm OTP traktuje kod jak jednorazowe hasło).
Wyjście: `{ "token": "<JWT na 30 dni>", "record": { ...użytkownik... } }`.

```bash
# api-example: auth-with-otp-success
# expected: 200
# Logowanie poprawnym kodem. $OTP_ID bierzemy z odpowiedzi request-otp,
# $OTP_CODE przepisujemy z e-maila (6 cyfr). Token zapisujemy w $TOKEN.
curl -sS -X POST "$BASE/api/collections/users/auth-with-otp" \
  -H "Content-Type: application/json" \
  -d '{"otpId": "$OTP_ID", "password": "$OTP_CODE"}'
```

Zachowanie brzegowe: limit **5 prób / 180 s jest zahardkodowany** w PocketBase
(ADR-0011) — szósta próba wymaga ponownego wysłania kodu. Zły kod → `400`:

```bash
# api-example: auth-with-otp-wrong-code
# expected: 400
# Zły kod do poprawnego otpId — liczy się do limitu 5 prób / 180 s.
curl -sS -X POST "$BASE/api/collections/users/auth-with-otp" \
  -H "Content-Type: application/json" \
  -d '{"otpId": "$OTP_ID", "password": "000000"}'
```

Kody błędów: `200`, `400` (zły kod albo wygasły `otpId`), `404` (nieistniejący `otpId`),
`429` (przekroczony limit prób albo limit per IP `*:auth` 2 żądania / 3 s).

### 3.3 `POST /api/collections/users/auth-refresh`

Odnowienie sesji. Wejście: brak ciała, sam nagłówek `Authorization: <token>`.
Wyjście: `{ "token": "<nowy JWT>", "record": { ... } }`. Wygasły token → `401`.

```bash
# api-example: auth-refresh
# expected: 200
# Odnowienie sesji zalogowanego pielgrzyma ($USER_TOKEN z auth-with-otp).
curl -sS -X POST "$BASE/api/collections/users/auth-refresh" \
  -H "Authorization: $USER_TOKEN"
```

```bash
# api-example: auth-refresh-bad-token
# expected: 401
# Fałszywy albo wygasły token — klient ma wylogować i pokazać ekran kodu.
curl -sS -X POST "$BASE/api/collections/users/auth-refresh" \
  -H "Authorization: nie-prawdziwy-token"
```

### 3.4 `GET /api/health`

Healthcheck kontenera i smoke testów po wdrożeniu. Bez uwierzytelniania.
Odpowiedź: `{ "message": "API connected!", "code": 200, "data": {} }`.

```bash
# api-example: health-check
# expected: 200
curl -sS "$BASE/api/health"
```

### 3.5 `POST /api/backups` (tylko superuser, przez tunel SSH)

Tworzenie kopii zapasowej ZIP katalogu danych. Dostęp **wyłącznie z kontem superusera**;
panel `/_/` i ten endpoint nie są wystawione publicznie (Caddy zwraca `404`,
dostęp tunelem SSH — ADR-0011 § 7). Wejście: `{}` (nazwę generuje serwer).
Wyjście: `{ "name": "<nazwa.zip>" }`. Bez tokenu superusera → `401`.

```bash
# api-example: backups-requires-auth
# expected: 401
# Anonimowe wywołanie backupu — serwer odmawia (potrzebny token superusera).
curl -sS -X POST "$BASE/api/backups" \
  -H "Content-Type: application/json" \
  -d '{}'
```

Procedura backupu i odtwarzania: [`operacje.md`](operacje.md) § 4
(kopia API **plus** kopia wolumenu `pb_data` — obie, nadmiarowo).

### 3.6 Pliki: `GET /api/files/<kolekcja>/<id>/<nazwa>?thumb=`

Pliki pól `file` (np. `hero_image` pielgrzymki). Miniatury: `?thumb=100x100`
(format `WxH`, np. `?thumb=0x256` skaluje do wysokości). Nieistniejący plik → `404`.

```bash
# api-example: files-missing
# expected: 404
# Nieistniejący plik (zły id albo nazwa) — tak wygląda odpowiedź zamiast obrazka.
curl -sS "$BASE/api/files/pilgrimages/$PILGRIMAGE_ID/nie-ma-takiego.png?thumb=100x100" \
  --oauth2-bearer "$TOKEN"
```

## 4. Skąd wziąć `$TOKEN`

1. `request-otp` z własnym adresem (przykład `request-otp`) → `otpId`.
2. Kod z e-maila (skrzynka testowa / prawdziwa) + `auth-with-otp` (przykład
   `auth-with-otp-success`) → `token`.
3. `export TOKEN=<wklejony token>` i używamy `--oauth2-bearer "$TOKEN"`.
4. Operacje panelu (tworzenie treści, listy uczestników) wymagają tokenu **admina**
   (nadaje administrator w panelu `/_/`). Próba z tokenem zwykłego użytkownika → `400`
   (odmowa `createRule`, § 5) albo `403` (odmowa `list/view`):

```bash
# api-example: pilgrimages-create-forbidden
# expected: 400
# Zwykły pielgrzym nie utworzy pielgrzymki (operacja tylko dla admina).
# Uwaga: odmowa createRule zwraca 400 z pustym data (tak zachowuje się
# PocketBase 0.40.5), a nie 403 — patrz tabela kodów w § 5.
curl -sS -X POST "$BASE/api/collections/pilgrimages/records" \
  -H "Content-Type: application/json" \
  -H "Authorization: $USER_TOKEN" \
  -d '{"name": "Nie moja pielgrzymka", "slug": "cudza-2026", "edition": 2026, "start_date": "2026-08-15 06:00:00.000Z", "end_date": "2026-08-20 18:00:00.000Z", "status": "draft", "enrollment_open": false, "collect_pesel": false, "retention_months": 12}'
```

## 5. Kody błędów

Format błędu PocketBase (zawsze ten sam kształt):

```json
{ "code": 400, "message": "Failed to load the submitted data.", "data": { "email": { "code": "validation_required", "message": "Missing required value." } } }
```

Czyli: `code` (HTTP), `message` (ogólny), `data` (pole → `{ code, message }`).
Klient mapuje to na `Result<T>` (`packages/api-client/src/http.ts` → `result.ts`):
sukces to `ok(dane)`, każdy błąd HTTP to `ApiError` → `toAppError()` → `AppError`
z polskim komunikatem (`kind`: `validation` / `unauthorized` / `forbidden` /
`network` / `timeout` / `server` / `unknown`; `retryable: true` tylko dla `429`/`5xx`/sieci).

| Kod | Kiedy | Co robić |
| --- | --- | --- |
| `400` | walidacja; kody domenowe: `consent_required` (brak `consent_processing`), `health_consent_required` (wpisane `health_notes` bez `consent_health`), `consent_version_mismatch` (stara `consent_version`) | poprawić zaznaczone pola, pokazać komunikat z `pl.json` |
| `401` | brak albo wygasły token | wylogować, pokazać ekran kodu OTP |
| `403` | reguła list/view/update/delete odmawia (np. cudzy rekord, rejestr dla nie-admina) | nie ponawiać — pokazać „brak uprawnień" |
| `400` | **odmowa reguły create** — PocketBase 0.40.5 zwraca `400 {"data":{},"message":"Failed to create record."}` zamiast `403` (zweryfikowane testem; testy reguł akceptują `[400,403]`) | jak `403`: nie ponawiać, pokazać „brak uprawnień" |
| `404` | (a) rekord nie istnieje **albo** (b) reguła go przed Tobą ukrywa — odpowiedź jest identyczna celowo (nie da się odróżnić „nie ma" od „nie wolno") | nie rozróżniać w UI; w diagnostyce sprawdzić regułę z § 2 |
| `429` | limit (OTP per e-mail, limiter per IP, `Retry-After` w nagłówku) | odczekać `Retry-After` i ponowić raz |
| `500` | błąd serwera | sprawdzić logi kontenera, zgłosić issue z czasem i maskowanym adresem |

Przykład odrzucenia zapisu bez zgody (hook `participants`, kod `consent_required`):

```bash
# api-example: participants-create-invalid
# expected: 400
# Zapis bez consent_processing — serwer odmawia (token zwykłego użytkownika).
curl -sS -X POST "$BASE/api/collections/participants/records" \
  -H "Content-Type: application/json" \
  -H "Authorization: $USER_TOKEN" \
  -d '{"user": "$USER_ID", "pilgrimage": "$PILGRIMAGE_ID", "first_name": "Jan", "last_name": "Kowalski", "email": "uczestnik@example.com", "phone": "600100200", "status": "pending"}'
```

## 6. Czego nie robimy w API

1. **Brak własnych endpointów CRUD** — używamy wbudowanych `/api/collections/...`.
   Własny endpoint to nowy kontrakt do utrzymania i nowa powierzchnia błędów.
2. **Brak endpointu sprawdzającego istnienie konta** — `request-otp` odpowiada
   identycznie dla znanego i nieznanego adresu (R-09, przykład `request-otp-unknown`).
3. **Brak endpointów hasłowych** — `passwordAuth.enabled = false` (ADR-0003 § 7).
   Pole `password` w `auth-with-otp` to nazwa wbudowanego pola na kod, nie hasło użytkownika.
4. **Brak tokenu w query stringu** — wyłącznie nagłówek `Authorization` (R-05).
5. **Brak `fetch` poza `packages/api-client`** — komponenty Vue wołają repozytoria
   klienta, nigdy `fetch`/`pb.collection(...)` wprost (AGENTS.md § 6).
6. **Klient nie zastępuje reguł serwera** — filtr w zapytaniu to wygoda, nie ochrona;
   reguła z § 2 odcina cudze dane niezależnie od tego, co wyśle klient (§ 8).

## 7. Przykłady per kolekcja

Poniższe przykłady pokrywają każdą z 14 kolekcji (wymóg kompletności testu:
co najmniej jeden przykład na kolekcję). `$TOKEN` = token superusera/admina,
`$USER_TOKEN` = token zwykłego użytkownika, pozostałe `$ZMIENNE` podstawia harness testowy.

### users

```bash
# api-example: users-view-own
# expected: 200
# Podgląd własnego rekordu (reguła: id = @request.auth.id).
curl -sS "$BASE/api/collections/users/records/$USER_ID" \
  -H "Authorization: $USER_TOKEN"
```

### pilgrimages

```bash
# api-example: pilgrimages-list
# expected: 200
# Publiczna lista opublikowanych pielgrzymek (50 na stronę).
curl -sS "$BASE/api/collections/pilgrimages/records?page=1&perPage=50&sort=-edition" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: pilgrimages-view
# expected: 200
curl -sS "$BASE/api/collections/pilgrimages/records/$PILGRIMAGE_ID" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: pilgrimages-create
# expected: 200
# Tworzenie pielgrzymki (tylko admin). Daty w UTC, format ze spacją.
curl -sS -X POST "$BASE/api/collections/pilgrimages/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"name": "Pielgrzymka Wojskowa 2026", "slug": "pielgrzymka-2026", "edition": 2026, "start_date": "2026-08-15 06:00:00.000Z", "end_date": "2026-08-20 18:00:00.000Z", "status": "published", "enrollment_open": true, "collect_pesel": false, "retention_months": 12}'
```

### groups

```bash
# api-example: groups-list
# expected: 200
curl -sS "$BASE/api/collections/groups/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: groups-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/groups/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "name": "Grupa 1 — Biało-czerwona", "color": "#C8102E", "sort_order": 1}'
```

### participants

```bash
# api-example: participants-create
# expected: 200
# Zapis uczestnika ze zgodami (wersja klauzuli musi być aktualna).
curl -sS -X POST "$BASE/api/collections/participants/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "first_name": "Jan", "last_name": "Kowalski", "email": "jan.kowalski@example.com", "phone": "600100200", "consent_processing": true, "consent_version": "2026-01", "consent_at": "2026-10-25 10:00:00.000Z", "consent_source": "web", "status": "pending"}'
```

```bash
# api-example: participants-view
# expected: 200
curl -sS "$BASE/api/collections/participants/records/$PARTICIPANT_ID" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: participants-update
# expected: 200
# Organizator potwierdza zapis (tylko admin zmienia status).
curl -sS -X PATCH "$BASE/api/collections/participants/records/$PARTICIPANT_ID" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"status": "confirmed"}'
```

### songs

```bash
# api-example: songs-view
# expected: 200
curl -sS "$BASE/api/collections/songs/records/$SONG_ID" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: songs-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/songs/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "slug": "boze-cos-polske", "title": "Boże, coś Polskę", "category": "Patriotyczne", "tags": ["hymn"], "lines": [{"text": "Boże, coś Polskę", "chords": "D G"}], "sort_order": 1, "is_published": true}'
```

```bash
# api-example: songs-update
# expected: 200
curl -sS -X PATCH "$BASE/api/collections/songs/records/$SONG_ID" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"sort_order": 2}'
```

```bash
# api-example: songs-delete
# expected: 204
# Usunięcie pieśni (tylko admin). Sukces to pusta odpowiedź 204.
curl -sS -X DELETE "$BASE/api/collections/songs/records/$SONG_DELETE_ID" \
  --oauth2-bearer "$TOKEN"
```

### content_imports

```bash
# api-example: content-imports-list
# expected: 200
# Znaczniki wersji importu treści (kolekcja wewnętrzna, tylko superuser).
curl -sS "$BASE/api/collections/content_imports/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### feedback

```bash
# api-example: feedback-create
# expected: 200
# Zgłoszenie treści jest publiczne i anonimowe - bez tokenu i bez danych konta.
curl -sS -X POST "$BASE/api/collections/feedback/records" \
  -H "Content-Type: application/json" \
  -d '{"source": "song_report", "category": "content_error", "message": "Przykładowe zgłoszenie błędu w pieśni.", "song_slug": "barka", "song_title": "Barka"}'
```

### feedback_settings

```bash
# api-example: feedback-settings-list
# expected: 200
# Odczyt publiczny; brak rekordu oznacza anonimową opinię wyłączoną.
curl -sS "$BASE/api/collections/feedback_settings/records?perPage=1" \
  --oauth2-bearer "$TOKEN"
```

### prayers

```bash
# api-example: prayers-list
# expected: 200
curl -sS "$BASE/api/collections/prayers/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: prayers-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/prayers/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "slug": "modlitwa-poranna", "title": "Modlitwa poranna", "category": "Poranne", "body": "Panie, dziękujemy za nowy dzień.", "sort_order": 1, "is_published": true}'
```

### plan_days

```bash
# api-example: plan-days-list
# expected: 200
curl -sS "$BASE/api/collections/plan_days/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&sort=day_number&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: plan-days-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/plan_days/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "date": "2026-08-16 00:00:00.000Z", "day_number": 2, "title": "Dzień 2 — Droga", "is_published": true}'
```

### events

```bash
# api-example: events-list
# expected: 200
curl -sS "$BASE/api/collections/events/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&sort=starts_at&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: events-view
# expected: 200
curl -sS "$BASE/api/collections/events/records/$EVENT_ID" \
  --oauth2-bearer "$TOKEN"
```

### map_points

```bash
# api-example: map-points-list
# expected: 200
curl -sS "$BASE/api/collections/map_points/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

```bash
# api-example: map-points-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/map_points/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "name": "Kaplica polowa", "lat": 52.2297, "lng": 21.0122, "category": "kaplica", "is_published": true}'
```

### map_routes

```bash
# api-example: map-routes-list
# expected: 200
# Trasy pielgrzymki (odcinki między punktami mapy, ADR-0037).
curl -sS "$BASE/api/collections/map_routes/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### news

```bash
# api-example: news-list
# expected: 200
# Ogłoszenia pielgrzymki (szkice widzi administracja).
curl -sS "$BASE/api/collections/news/records?perPage=1" \
  --oauth2-bearer "$TOKEN"
```

### people

```bash
# api-example: people-list
# expected: 200
# Książka kontaktów pielgrzymki; odczyt dla przypisanego pielgrzyma, opiekuna (ADR-0072) i administracji.
curl -sS "$BASE/api/collections/people/records?perPage=1" \
  --oauth2-bearer "$TOKEN"
```

### pilgrimage_documents

```bash
# api-example: pilgrimage-documents-list
# expected: 200
# Dokumenty pielgrzymki (PDF-y i linki) - widoczne po zalogowaniu.
curl -sS "$BASE/api/collections/pilgrimage_documents/records?perPage=1" \
  --oauth2-bearer "$TOKEN"
```

### drive_links

```bash
# api-example: drive-links-list
# expected: 200
# Linki do dysku (Google Drive, OneDrive) - API zwraca tylko linki ogólne i grup
# zalogowanego pielgrzyma (ADR-0068).
curl -sS "$BASE/api/collections/drive_links/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### user_points

```bash
# api-example: user-points-list
# expected: 200
# Własne punkty zalogowanego użytkownika (reguła odcina cudze).
curl -sS "$BASE/api/collections/user_points/records?perPage=100" \
  -H "Authorization: $USER_TOKEN"
```

```bash
# api-example: user-points-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/user_points/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"user": "$USER_ID", "pilgrimage": "$PILGRIMAGE_ID", "name": "Miejsce biwaku", "lat": 52.23, "lng": 21.01, "note": "Dobre zejście ze szlaku"}'
```

### favorites

```bash
# api-example: favorites-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/favorites/records" \
  -H "Content-Type: application/json" \
  -H "Authorization: $USER_TOKEN" \
  -d '{"user": "$USER_ID", "pilgrimage": "$PILGRIMAGE_ID", "item_type": "song", "item_id": "$SONG_ID"}'
```

```bash
# api-example: favorites-delete
# expected: 204
curl -sS -X DELETE "$BASE/api/collections/favorites/records/$FAV_DELETE_ID" \
  --oauth2-bearer "$TOKEN"
```

### push_subscriptions

```bash
# api-example: push-subscriptions-create
# expected: 200
curl -sS -X POST "$BASE/api/collections/push_subscriptions/records" \
  -H "Content-Type: application/json" \
  --oauth2-bearer "$TOKEN" \
  -d '{"user": "$USER_ID", "pilgrimage": "$PILGRIMAGE_ID", "endpoint": "https://push.example.com/subskrypcja-testowa", "p256dh": "testowy-klucz-p256dh", "auth": "testowy-sekret-auth"}'
```

### push_outbox

```bash
# api-example: push-outbox-list
# expected: 200
# Kolejka powiadomień o zmianie planu — wyłącznie konto techniczne `push_worker`
# (S-09), nie superuser; rola `user` nie ma dostępu. Treść bez danych osobowych.
curl -sS "$BASE/api/collections/push_outbox/records?sent_at=&sort=created&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### push_worker

```bash
# api-example: push-worker-list
# expected: 200
# Konto techniczne workera (S-09). Rekord zakłada entrypoint API z PB_WORKER_*;
# lista wymaga superusera, a sam worker loguje się auth-with-password.
curl -sS "$BASE/api/collections/push_worker/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### media_worker

```bash
# api-example: media-worker-list
# expected: 200
# Konto techniczne workera konwersji nagrań (ADR-0069). Lista wymaga superusera;
# worker loguje się auth-with-password z PB_MEDIA_WORKER_*.
curl -sS "$BASE/api/collections/media_worker/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### recording_categories

```bash
# api-example: recording-categories-list
# expected: 200
# Kategorie nagrań (ADR-0069). Pielgrzym widzi kategorie wspólne i swojej pielgrzymki;
# zapis wyłącznie superadmin albo admin własnej pielgrzymki.
curl -sS "$BASE/api/collections/recording_categories/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### recordings

```bash
# api-example: recordings-list
# expected: 200
# Nagrania (ADR-0069). Pielgrzym widzi wyłącznie status `ready`; administracja
# tworzy i ponawia `pending`, a worker wykonuje przejścia `pending -> processing -> ready | failed`.
curl -sS "$BASE/api/collections/recordings/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### recording_sources

```bash
# api-example: recording-sources-list
# expected: 200
# Oryginał nagrania (ADR-0069), osobna kolekcja z plikiem `protected`. Czytają ją
# superadmin, admin własnej pielgrzymki i worker; pielgrzym nie dostaje pliku źródłowego.
curl -sS "$BASE/api/collections/recording_sources/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### idempotency_keys

```bash
# api-example: idempotency-keys-list
# expected: 200
# Wewnętrzna kolekcja kluczy X-Idempotency-Key; lista tylko dla superusera.
curl -sS "$BASE/api/collections/idempotency_keys/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### access_logs

```bash
# api-example: access-logs-list
# expected: 200
# Rejestr dostępu — tylko admin. Zwykły użytkownik dostaje 403.
curl -sS "$BASE/api/collections/access_logs/records?sort=-created&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### email_messages

```bash
# api-example: email-messages-list
# expected: 200
# Kolejka wysyłki (diagnostyka dostarczalności) — tylko admin, bez treści kodów.
curl -sS "$BASE/api/collections/email_messages/records?sort=-created&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### data_requests

```bash
# api-example: data-requests-list
# expected: 200
# Wnioski o usunięcie danych — admin widzi wszystkie, użytkownik własny.
curl -sS "$BASE/api/collections/data_requests/records?sort=-received_at&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### deletion_tokens

```bash
# api-example: deletion-tokens-list
# expected: 200
# Tokeny potwierdzające usunięcie konta — dostęp wyłącznie dla superusera.
curl -sS "$BASE/api/collections/deletion_tokens/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```

### retention_reports

```bash
# api-example: retention-reports-list
# expected: 200
# Raporty retencji — tylko admin; zakres bez danych osobowych.
curl -sS "$BASE/api/collections/retention_reports/records?sort=-planned_for&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

### security_events

```bash
# api-example: security-events-list
# expected: 200
# Zdarzenia bezpieczeństwa — tylko admin; e-mail maskowany, brak kodów OTP.
curl -sS "$BASE/api/collections/security_events/records?sort=-occurred_at&perPage=100" \
  --oauth2-bearer "$TOKEN"
```


### chat_rooms

```bash
# api-example: chat-rooms-list
# expected: 200
# Lista pokojów czatu przypisanej pielgrzymki (wymaga członkostwa/reguł).
curl -sS "$BASE/api/collections/chat_rooms/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_messages

```bash
# api-example: chat-messages-list
# expected: 200
# Wiadomości pokoju (najnowsze pierwsze), tylko dla członków pokoju.
curl -sS "$BASE/api/collections/chat_messages/records?filter=room%3D%22$ROOM_ID%22&sort=-created&perPage=30" \
  -H "Authorization: $TOKEN"
```

### chat_reactions

```bash
# api-example: chat-reactions-list
# expected: 200
# Reakcje wiadomości w pokoju dostępnym dla użytkownika.
curl -sS "$BASE/api/collections/chat_reactions/records?filter=message%3D%22$MESSAGE_ID%22&perPage=100" \
  -H "Authorization: $TOKEN"
```

### chat_polls

```bash
# api-example: chat-polls-list
# expected: 200
# Ankiety pokoju (dostęp zgodny z regułami członkostwa pokoju).
curl -sS "$BASE/api/collections/chat_polls/records?filter=room%3D%22$ROOM_ID%22&perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_poll_votes

```bash
# api-example: chat-poll-votes-list
# expected: 200
# Głosy ankiety (dostęp zgodny z regułami pokoju/ankiety).
curl -sS "$BASE/api/collections/chat_poll_votes/records?filter=poll%3D%22$POLL_ID%22&perPage=200" \
  -H "Authorization: $TOKEN"
```

### chat_pins

```bash
# api-example: chat-pins-list
# expected: 200
# Przypięte wiadomości, ogłoszenia i przypomnienia pokoju (ADR-0049).
curl -sS "$BASE/api/collections/chat_pins/records?filter=room%3D%22$ROOM_ID%22&perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_mention_groups

```bash
# api-example: chat-mention-groups-list
# expected: 200
# Grupy wzmianek `@tag` pokoju; zarządza sztab, czytają członkowie pokoju (ADR-0063).
curl -sS "$BASE/api/collections/chat_mention_groups/records?filter=room%3D%22$ROOM_ID%22&perPage=50"   -H "Authorization: $TOKEN"
```

### chat_message_archive

```bash
# api-example: chat-message-archive-list
# expected: 200
# Archiwum szyfrogramów usuniętych wiadomości (kolekcja wewnętrzna, tylko superuser; ADR-0063).
curl -sS "$BASE/api/collections/chat_message_archive/records?perPage=10"   --oauth2-bearer "$TOKEN"
```

### chat_room_prefs

```bash
# api-example: chat-room-prefs-list
# expected: 200
# Preferencje wyciszenia powiadomień zalogowanego użytkownika (ADR-0049).
curl -sS "$BASE/api/collections/chat_room_prefs/records?perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_user_keys

```bash
# api-example: chat-user-keys-list
# expected: 200
# Klucze publiczne tożsamości czatu (ADR-0060); klucz publiczny nie jest sekretem, zapis tylko własnego.
curl -sS "$BASE/api/collections/chat_user_keys/records?perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_key_backups

```bash
# api-example: chat-key-backups-list
# expected: 200
# Własna kopia klucza prywatnego zaszyfrowana kodem odzyskiwania (ADR-0060); cudzych kopii nie widać.
curl -sS "$BASE/api/collections/chat_key_backups/records?perPage=1" \
  -H "Authorization: $TOKEN"
```

### chat_room_keys

```bash
# api-example: chat-room-keys-list
# expected: 200
# Własne opakowane klucze pokoi (ADR-0060); zapis przez hook, cudzych wierszy nie widać.
curl -sS "$BASE/api/collections/chat_room_keys/records?filter=room%3D%22$ROOM_ID%22&perPage=50" \
  -H "Authorization: $TOKEN"
```

### chat_push_outbox

Kolejka push czatu jest dostępna wyłącznie dla backendu i workera
(`listRule: @request.auth.collectionName = "push_worker"`). Token klienta dostaje
403; przykład wykonuje się tokenem superusera (obejście reguł), dlatego oczekuje 200.

```bash
# api-example: chat-push-outbox-list
# expected: 200
# Kolejka push czatu - dostęp tylko dla workera; superuser omija reguły.
curl -sS "$BASE/api/collections/chat_push_outbox/records?perPage=30" \
  -H "Authorization: $TOKEN"
```


### chat_attendance_checks

```bash
# api-example: chat-attendance-checks-list
# expected: 200
# Sprawdzenia obecności (Z-24); odczyt tylko dla członków pokoju/pielgrzymki.
curl -sS "$BASE/api/collections/chat_attendance_checks/records?perPage=10" \
  -H "Authorization: $TOKEN"
```

### chat_attendance_entries

```bash
# api-example: chat-attendance-entries-list
# expected: 200
# Wpisy obecności; użytkownik widzi własny wpis, sztab wpisy swojego sprawdzenia.
curl -sS "$BASE/api/collections/chat_attendance_entries/records?perPage=10" \
  -H "Authorization: $TOKEN"
```

### chat_attendance_tokens

```bash
# api-example: chat-attendance-tokens-list
# expected: 200
# Tokeny kodów QR obecności (ADR-0052); odczyt TYLKO dla sztabu (twórca
# sprawdzenia, admin pielgrzymki, opiekun grupy). Uczestnik dostaje 403/404.
curl -sS "$BASE/api/collections/chat_attendance_tokens/records?perPage=10" \
  -H "Authorization: $TOKEN"
```

### Endpointy hooków czatu (Z-24, ADR-0048/0049)

```bash
# api-example: chat-rooms-create-group
# expected: 200
# Zakłada (lub odnajduje) czat grupy; sztab: admin pielgrzymki, opiekun
# tej grupy albo opiekun, który tę grupę założył (ADR-0053). Uczestnik: 403.
curl -sS -X POST "$BASE/api/ordynariat/chat/rooms" \
  -H "Authorization: $TOKEN" -H "Content-Type: application/json" \
  -d '{"group": "$GROUP_ID"}'
```

```bash
# api-example: chat-groups-create
# expected: 200
# Nowa podgrupa pielgrzymki z czatu (ADR-0053). Może: admin pielgrzymki
# i opiekun przypisany do pielgrzymki; duplikat nazwy daje 409 group_exists.
curl -sS -X POST "$BASE/api/ordynariat/chat/groups" \
  -H "Authorization: $TOKEN" -H "Content-Type: application/json" \
  -d '{"pilgrimage": "$PILGRIMAGE_ID", "name": "Służba liturgiczna"}'
```

```bash
# api-example: chat-room-members-add
# expected: 200
# Dopisuje osoby z całej pielgrzymki do grupy pokoju (ADR-0053); osoby
# już w grupie są pomijane. Może: admin pielgrzymki, opiekun grupy
# i opiekun-tworca grupy; uczestnik dostaje 403.
curl -sS -X POST "$BASE/api/ordynariat/chat/rooms/$ROOM_ID/members" \
  -H "Authorization: $TOKEN" -H "Content-Type: application/json" \
  -d '{"userIds": ["$USER_ID"]}'
```

```bash
# api-example: chat-attendance-create
# expected: 200
# Tworzy sprawdzenie obecności z tokenem QR (jeden kod na sprawdzenie,
# ADR-0052). Wymaga pokoju, tytułu, deadline w przyszłości i ≤200 osób
# z tej samej pielgrzymki/pokoju.
curl -sS -X POST "$BASE/api/ordynariat/chat/attendance" \
  -H "Authorization: $TOKEN" -H "Content-Type: application/json" \
  -d '{"room": "$ROOM_ID", "title": "Zbiórka", "deadline": "2030-08-15T08:00:00.000Z", "userIds": ["$USER_ID"]}'
```

```bash
# api-example: chat-attendance-confirm
# expected: 200
# Potwierdza obecność SKANEM kodu - `code` musi zgadzać się z tokenem
# sprawdzenia (bez kodu lub ze złym: 400 invalid_qr).
curl -sS -X POST "$BASE/api/ordynariat/chat/attendance/$CHECK_ID/confirm" \
  -H "Authorization: $USER_TOKEN" -H "Content-Type: application/json" \
  -d '{"code": "$QR_TOKEN"}'
```

## 8. Operacje panelu: lista uczestników i eksport

Lista uczestników to zwykły `GET` z filtrem po pielgrzymce (przykład
`participants-list-filtered` w § 1.3). **Komentarz o regułach serwera:**
filtr `pilgrimage="<id>"` jedynie zawęża widok — to reguła `listRule`
(`user = @request.auth.id || admin`) decyduje, czyje dane wrócą.
Organizator z tokenem admina widzi wszystkich uczestników danej pielgrzymki;
pomyłka w `<id>` da pustą listę, a nie cudze dane.

Eksport do pliku robi skrypt `apps/api/seed/export.mjs` (token superusera,
uwierzytelnianie jak w § 4). Pobranie wierszy pod eksport to ten sam `GET`
z węższym wyborem pól (mniej danych przez sieć):

```bash
# api-example: participants-export
# expected: 200
# Wiersze pod eksport: filtr po pielgrzymce + tylko pola do druku + sortowanie.
# Reguła serwera i tak odcina wszystko spoza uprawnień wywołującego.
curl -sS "$BASE/api/collections/participants/records?filter=pilgrimage%3D%22$PILGRIMAGE_ID%22&fields=id%2Cfirst_name%2Clast_name%2Cemail%2Cphone%2Cstatus&sort=last_name%2Cfirst_name&perPage=100" \
  --oauth2-bearer "$TOKEN"
```

Nieistniejący rekord (albo ukryty regułą — odpowiedź identyczna, patrz § 5):

```bash
# api-example: record-missing
# expected: 404
curl -sS "$BASE/api/collections/participants/records/000000000000000" \
  --oauth2-bearer "$TOKEN"
```

## 9. Cheatsheet filtrów

| Chcę | Filtr (po `?filter=`) |
| --- | --- |
| uczestnicy pielgrzymki | `pilgrimage="<id>"` |
| potwierdzeni uczestnicy | `pilgrimage="<id>" && status="confirmed"` |
| pieśni z „Maryja" w tytule | `title~"Maryja"` |
| wszystko poza anulowanymi | `status!="cancelled"` |
| wydarzenia od dziś | `starts_at>="2026-08-16 00:00:00.000Z"` |
| punkty jednej kategorii | `category="kaplica"` |
| rekordy konkretnego użytkownika | `user="<id>"` |

Pełna składnia: reguły i operatory PocketBase 0.40 (ten dokument), testy reguł:
`tests/integration/access-rules.test.mjs`.


## 10. Czat (ADR-0048, ADR-0049)

Kolekcje: `chat_rooms`, `chat_messages`, `chat_reactions`, `chat_polls`, `chat_poll_votes`, `chat_pins`, `chat_room_prefs` (klient), `chat_push_outbox` (tylko backend/worker). Standardowe endpointy PocketBase `/api/collections/<nazwa>/records` z regułami dostępu opisanymi w `reguly-dostepu.md`.

- **Katalog RODO i prywatne 1-na-1 (`ADR-0049`):** `GET /api/ordynariat/chat/directory?pilgrimage=<id>` zwraca bezpieczną listę adresatów (`Imię N.`, grupa, rola, oficjalny telefon służbowy grupy/pielgrzymki — bez e-maili ani prywatnych telefonów). `POST /api/ordynariat/chat/direct` idempotentnie otwiera pokój `direct` w obrębie pielgrzymki. `POST /api/ordynariat/chat/rooms/<id>/share-history` wysyła wpis systemowy z ostatnimi wiadomościami.
- **Podgrupy z czatu (`ADR-0053`):** `POST /api/ordynariat/chat/groups` zakłada nową podgrupę pielgrzymki (admin lub opiekun przypisany do pielgrzymki; duplikat nazwy → `409 group_exists`), pokój czatu tworzy hook przy zapisie grupy. `POST /api/ordynariat/chat/rooms/<id>/members` dopisuje osoby z całej pielgrzymki do grupy pokoju (`participants.group`); sztab: admin pielgrzymki, opiekun grupy i opiekun, który grupę założył (`groups.created_by`).
- **Realtime (SSE):** klient używa `GET/POST /api/realtime` z nagłówkiem `Authorization` (fetch+parser, nie `EventSource`) i subskrybuje tematy `chat_messages`, `chat_rooms`, `chat_reactions`, `chat_polls`, `chat_poll_votes`, `chat_pins`, `chat_room_prefs`.
- **Wysyłka wiadomości:** `POST /api/collections/chat_messages/records` (JSON dla tekstu, `multipart/form-data` dla załączników w polu `attachments`). Pola `author`, `author_name`, `link_urls`, `pilgrimage`, `group`, `room_type`, `dm_participants`, `reply_preview`, `reply_author_name`, `mentions` są ustawiane/walidowane hookami serwera.
- **Szyfrowanie end-to-end (`ADR-0060`):** `POST /api/collections/chat_messages/records` przyjmuje wyłącznie szyfrogram (`ciphertext`, `iv`, `key_version`, pole `body` puste); jawny tekst zwraca `400`; `key_version` musi być bieżącą wersją klucza pokoju (po rotacji starsza wersja zwraca `400` „Klucz pokoju jest nieaktualny"), a autor musi mieć własną kopię tej wersji. Klucze: kolekcje `chat_user_keys`, `chat_key_backups`, `chat_room_keys` (reguły w `reguly-dostepu.md`) oraz `GET /api/ordynariat/chat/rooms/:room/keys/status` (`currentVersion`, `rotationNeeded`, `members[{user, publicKey, versions}]`; tylko członek pokoju). Serwer nie zna kluczy ani treści; `mentions` klient przesyła jawnie, bo serwer nie widzi treści.
- **Push:** worker wysyła wpisy z `chat_push_outbox` (per odbiorca, treść skrócona, retencja 24 h); odbiorcy z `chat_room_prefs.muted = true` są pomijani.

Uwagi: reguły izolacji pokojów `direct` oraz dostępu do grup podlegają weryfikacji integracyjnej w `tests/integration/chat.test.mjs`.

## 11. Cloudflare Workers AI (ADR-0080)

### ai_provider_settings

Kolekcja `ai_provider_settings` przechowuje konfigurację dostawcy AI (zaszyfrowany AES-256-GCM token API, Account ID i wybrane modele). Reguły API są **deny-all** dla klientów (`403`/`404`) — panel admina korzysta wyłącznie z endpointów `/api/ordynariat/admin/cloudflare-ai` (maskowany klucz, tylko rola `admin`/`superadmin`), a aplikacja pielgrzyma wywołuje `/api/ordynariat/ai/cloudflare/{status,chat,transcribe,ocr}`.

```bash
# api-example: ai-provider-settings-list
# expected: 200
# Kolekcja wewnętrzna (deny-all dla klientów); token superusera omija reguły.
curl -sS "$BASE/api/collections/ai_provider_settings/records?perPage=10" \
  --oauth2-bearer "$TOKEN"
```
