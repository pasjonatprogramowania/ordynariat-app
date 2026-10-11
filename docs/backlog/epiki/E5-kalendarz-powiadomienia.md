# E5 — Kalendarz, eksport i powiadomienia

- **Cel epiku:** dostarczyć pielgrzymowi plan pielgrzymki w kalendarzu telefonu (publiczny feed iCal oraz plik `.ics` pojedynczego wydarzenia) i powiadomienie push o zmianie planu — bez logowania w aplikacji kalendarza i bez zbierania nowych danych poza wyraźną zgodą użytkownika.
- **Wartość dla użytkownika:** pielgrzym ma plan w kalendarzu telefonu (działa bez internetu i przypomina o wyjściu grupy) oraz dowiaduje się o zmianie planu z wyprzedzeniem, a nie na miejscu zbiórki.
- **Zależne epiki:** wymaga E1 (B-03 tworzy `pilgrimages`, B-04 tworzy `plan_days` i `events`, B-06 daje helper testów API i skrypt `npm run test:api`), E2 (klient z F-04, widok wydarzenia F-13, ekran ustawień F-20) oraz — wyłącznie dla C-03 — E4 (`P-01`, service worker) i E7 (`D-01`, usługa `push-worker` w compose). Ten epik nie blokuje żadnego innego epiku; E9 dokumentuje subskrypcję kalendarza dla użytkownika.
- **Definicja ukończenia epiku (DoD):**
  - [ ] `GET /api/ordynariat/ical/{token}/feed.ics` zwraca `200` i `Content-Type: text/calendar; charset=utf-8` dla tokenu pielgrzymki o statusie `published`; token nieprawidłowy, token pielgrzymki w statusie `draft` oraz brak `ICAL_TOKEN_SECRET` nie zwracają **żadnych danych** (`404`/`500` z pustym ciałem — testy w `apps/api/tests/ical-feed.test.mjs`).
  - [ ] Pobrany plik `.ics` pojedynczego wydarzenia ma `Content-Type: text/calendar` i dokładnie jedno `VEVENT` z poprawnym `UID`, `DTSTART` w UTC, `LAST-MODIFIED` z daty modyfikacji rekordu oraz typem wydarzenia w `SUMMARY` i `CATEGORIES`.
  - [ ] Subskrypcja feedu działa w Google Calendar i Apple Calendar, godziny są prezentowane w strefie czasowej urządzenia, a feed nie zawiera żadnych danych osobowych (test skanujący wzorce e-mail i telefon).
  - [ ] **C-03 nie rozpoczyna się przed zatwierdzeniem ADR-0012 (powiadomienia push)** — kolekcje `push_subscriptions` i `push_outbox`, przejście service workera na `injectManifest`, klucze VAPID i usługa `push-worker` zmieniają model danych, kontrakt i zakres przetwarzania danych osobowych (AGENTS.md § 10.1).
  - [ ] `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` przechodzą dla zmienionych workspace'ów (wklejony wynik) — bramka z AGENTS.md § 9.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| C-01 | Subskrypcja kalendarza: publiczny feed iCal z tokenem w adresie | B-03, B-04, B-06, F-04 | L | `apps/api/hooks/icalFeed.pb.js`, `apps/web/src/features/plan/composables/useCalendarFeed.ts` |
| C-02 | Dodanie pojedynczego wydarzenia do kalendarza: plik `.ics` i Google Calendar | C-01, F-13 | M | `apps/web/src/features/plan/components/AddToCalendarButton.vue`, `apps/web/src/features/plan/utils/googleCalendarLink.ts` |
| C-03 | Powiadomienia push o zmianie planu (wymaga ADR-0012) | P-01, F-04, F-20, D-01, B-06 | L | `apps/web/src/pwa/sw.ts`, `apps/api/migrations/1751001000_push_notifications.js` |

---

## C-01 — Subskrypcja kalendarza: publiczny feed iCal z tokenem w adresie

**Cel:** powstaje publiczny, tylko-do-odczytu endpoint zwracający plan opublikowanej pielgrzymki w formacie ICS (RFC 5545) oraz kompozycja `useCalendarFeed`, która pobiera z API adres subskrypcji i udostępnia go interfejsowi; uwierzytelnieniem jest token w adresie, bo aplikacje kalendarza w telefonach nie obsługują logowania kodem OTP.

**Kontekst:** model danych opisuje dokładnie to, czego potrzebuje kalendarz: `docs/architecture/model-danych.md` § 3.7 (`plan_days.date`, `plan_days.is_published`) i § 3.8 (`events.starts_at`/`ends_at` — pełny znacznik UTC, `type`, `place_name`, `address`, `lat`, `lng`, `description`, `tips`); § 1 pkt 5 nakazuje trzymanie wszystkich czasów w UTC (kontenery `TZ=UTC`), a ADR-0005 § 8 — prezentację w czasie lokalnym urządzenia. Reguły z § 4 mówią, że plan i wydarzenia są publiczne, gdy `pilgrimages.status = "published"` i rekord dnia ma `is_published = true` (tak samo ustawia je B-06 dla kolekcji `events`) — feed nie ujawnia więc niczego, czego nie pokazuje ekran planu. W prototypie jedynym „eksportem" planu był `window.print()` (`legacy/pielgrzym-vue/src/views/PlanView.vue:16,26`, `docs/recon/01-frontend-audit.md` poz. 11) — nie istniała żadna droga do kalendarza telefonu. Ograniczenie techniczne: hooki JS PocketBase nie mają npm, a `require()` ładuje wyłącznie pliki lokalne (`docs/recon/04-backend-eval.md` § 6 pkt 12), dlatego generator ICS piszemy samodzielnie, bez bibliotek `ics`/`ical-generator`. Kontrakt routingu w przypiętej wersji 0.40.5: `routerAdd("GET", "/api/ordynariat/ical/{token}/feed.ics", (e) => { ... })`, parametr ścieżki przez `e.request.pathValue("token")`, nagłówki przez `e.response.header().set(...)`, treść przez `e.string(200, ics)`, a trasę wymagającą zalogowania chroni middleware `$apis.requireAuth()`. E1 (B-03) **nie** przewiduje pola z tokenem w `pilgrimages`, więc token jest wartością wyliczaną, a nie przechowywaną — to nie wymaga migracji ani nowego ADR-a.

**Zależy od:** B-03, B-04, B-06, F-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/package.json` | `{ "name": "@ordynariat/api-runtime", "private": true, "type": "commonjs" }` — hooki i migracje PocketBase to pliki CommonJS; dzięki temu test Node może je załadować, a skrypty Node w `apps/api` mają rozszerzenie `.mjs` |
| utwórz | `apps/api/hooks/lib/ical.js` | czysty generator ICS (CommonJS, zero zależności): escapowanie tekstu, składanie linii do 75 oktetów, znaczniki UTC, `VEVENT` i `VCALENDAR`, `tokenFor` |
| utwórz | `apps/api/hooks/icalFeed.pb.js` | trasy `GET /api/ordynariat/ical/link/{pilgrimageId}` i `GET /api/ordynariat/ical/{token}/feed.ics`, walidacja tokenu, zapytania do `pilgrimages`/`plan_days`/`events`, nagłówki HTTP |
| utwórz | `packages/api-client/src/repositories/calendarRepo.ts` | `calendarRepo.feedUrl(pilgrimageId): Promise<Result<string>>` |
| zmień | `packages/api-client/src/index.ts` | eksport `calendarRepo` (jedna linia) |
| utwórz | `apps/web/src/features/plan/composables/useCalendarFeed.ts` | stan i pobranie adresu subskrypcji, kopiowanie do schowka |
| zmień | `apps/web/src/locales/pl.json` | klucze `calendar.*` |
| zmień | `.env.example` | `ICAL_TOKEN_SECRET=` (puste w przykładzie, wartość tylko w `.env` na serwerze) |
| zmień | `docs/architecture/operacje.md` | § 9 — rotacja `ICAL_TOKEN_SECRET`; § 7 — objaw „feed zwraca 404 dla wszystkich po rotacji sekretu" |
| utwórz | `apps/api/tests/ical-generator.test.mjs` | testy jednostkowe generatora ICS i tokenu (bez Dockera) |
| utwórz | `apps/api/tests/ical-feed.test.mjs` | testy endpointu w kontenerze, w tym trzy przypadki negatywne |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/package.json` z `{ "name": "@ordynariat/api-runtime", "private": true, "type": "commonjs" }`. **Nie** dopisuj `apps/api` do `workspaces` w `package.json` w katalogu głównym (to nie jest paczka npm, tylko katalog runtime PocketBase).
2. Utwórz `apps/api/hooks/lib/ical.js` jako moduł CommonJS (`module.exports = { ... }`), **bez** `import`/`export` i bez odwołań do obiektów PocketBase (`$app`, `$security`, `routerAdd`). Dzięki temu ten sam plik ładuje JSVM PocketBase (przez `require` ze ścieżką bezwzględną z `__hooks`) i test w Node.
3. Zaimplementuj `toUtcStamp(value)`: przyjmij wartość pola PocketBase w postaci `2027-08-15 04:00:00.000Z` i zwróć `20270815T040000Z`; dla wartości nieparsowalnej (`null`, pusty string, `nie-data`) zwróć `null` — rekord z taką datą jest pomijany, ale cały feed pozostaje poprawny.
4. Zaimplementuj `escapeText`: odwrotny ukośnik podwajamy, średnik i przecinek poprzedzamy odwrotnym ukośnikiem, znak nowej linii zamieniamy na sekwencję `\\n`, a znak powrotu karetki usuwamy (RFC 5545 § 3.3.11). Escapowanie stosuj do `SUMMARY`, `LOCATION`, `DESCRIPTION` i `X-WR-CALNAME`.
5. Zaimplementuj `foldLine`: każda linia fizyczna ma najwyżej **75 oktetów** (nie znaków — liczymy bajty UTF-8), kontynuacja zaczyna się od jednej spacji, a znak wielobajtowy nie może zostać przecięty (iteruj po punktach kodowych, nie po `charCodeAt`).
6. Zaimplementuj `typeLabel(type)` ze słownikiem zgodnym z modelem (`docs/architecture/model-danych.md` § 3.8, potwierdzonym w B-04): `departure` → `Wymarsz`, `mass` → `Msza`, `meal` → `Posiłek`, `rest` → `Odpoczynek`, `prayer` → `Modlitwa`, `transport` → `Przejazd`, `other` → `Inne`; wartość nieznana → `Inne` (nigdy nie przerywaj generowania feedu).
7. Zaimplementuj `buildEvent(event, { now })`: `UID:` z identyfikatora wydarzenia i stałej domeny (na przykład `<event.id>` plus `"@"` plus `"ordynariat.example.org"`), `DTSTAMP` równe `now`, `DTSTART` z `startsAt`, `DTEND` z `endsAt` **albo** `DTSTART + FALLBACK_DURATION_MINUTES` (60), gdy końca brak — to decyzja prezentacyjna (kalendarze słabo renderują wydarzenia zerowej długości), nigdy nie zapisywana do bazy; `SEQUENCE:0` (model nie ma licznika wersji — nie udawaj rosnącej wartości), `LAST-MODIFIED` z pola `updated` rekordu (to ono powoduje odświeżenie wpisu w kalendarzu), `SUMMARY:<etykieta typu> — <tytuł>`, `CATEGORIES:<typ>` (surowa wartość z bazy, np. `mass`), `LOCATION:<placeName>, <address>` (tylko niepuste części), `GEO:<lat>;<lng>` gdy obie wartości są liczbami, `DESCRIPTION` = opis i wskazówki (`tips` jako osobne linie poprzedzone myślnikiem).
8. **Do `DESCRIPTION` nie wstawiaj danych kontaktowych** (`contact_name`, `contact_role`, `contact_phone`) ani informacji o grupach. Feed jest publiczny dla każdego, kto zna adres, a ADR-0010 § 2 nakazuje minimalizację; kontakt do koordynatora pokazuje ekran wydarzenia (F-13) po zalogowaniu.
9. Zaimplementuj `buildCalendar({ name, events, now })`: `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID:-//Ordynariat Polowy WP//Pielgrzym//PL`, `CALSCALE:GREGORIAN`, `METHOD:PUBLISH`, `X-WR-CALNAME:<nazwa pielgrzymki>`, bloki `VEVENT` i `END:VCALENDAR`; **każda linia kończy się parą CRLF**. Nie dodawaj `X-WR-TIMEZONE` ani `VTIMEZONE` — godziny są w UTC z sufiksem `Z`, więc klient sam pokaże je w strefie urządzenia (ADR-0005 § 8).
10. Zaimplementuj `tokenFor(pilgrimageId, sign)`: `sign("ical:v1:" + pilgrimageId)` bez końcowych znaków `=`, przycięte do 32 znaków, gdzie `sign` jest wstrzykiwaną funkcją podpisu. Kontrakt tokenu: dokładnie 32 znaki z alfabetu `[A-Za-z0-9_-]`, deterministyczny dla pary (pielgrzymka, sekret), różny dla różnych pielgrzymek i różnych sekretów.
11. W `apps/api/hooks/icalFeed.pb.js` odczytaj sekret raz: `const secret = $os.getenv("ICAL_TOKEN_SECRET")`; zdefiniuj `const sign = (msg) => $security.hs256(msg, secret)` i przekazuj go do `tokenFor`. Porównuj tokeny przez `$security.equal(provided, expected)` (porównanie odporne na pomiar czasu), nigdy przez `===`. Gdy `secret` jest pusty — **żadna** z tras nie odpowiada danymi: `500` z pustym ciałem (fail closed).
12. Zarejestruj trasę `GET /api/ordynariat/ical/link/{pilgrimageId}` z middleware `$apis.requireAuth()`: brak sekretu → `500` z ciałem `{"error":"ical.secretMissing"}`; `$app.findRecordById("pilgrimages", id)` rzuca lub rekord ma `status` inny niż `published` → `404` z ciałem `{"error":"ical.notPublished"}`; `$app.settings().meta.appURL` puste → `500` z ciałem `{"error":"ical.baseUrlMissing"}` (nigdy nie zwracaj adresu relatywnego — kalendarz w telefonie go nie przyjmie); w przeciwnym razie `200` z ciałem `{"url":"<appURL>/api/ordynariat/ical/<token>/feed.ics"}`.
13. Zarejestruj trasę publiczną `GET /api/ordynariat/ical/{token}/feed.ics`: brak sekretu → `500` i puste ciało; odczytaj token przez `e.request.pathValue("token")`; znajdź pielgrzymkę, iterując po `$app.findRecordsByFilter("pilgrimages", 'status = "published"', "", 200, 0)` i porównując `tokenFor(record.id, sign)` z tokenem z adresu przez `$security.equal`; brak trafienia → `404`, puste ciało i `Cache-Control: no-store`. Odpowiedź `404` nie może zawierać nazwy pielgrzymki, liczby pielgrzymek ani żadnego tytułu wydarzenia.
14. Dla znalezionej pielgrzymki pobierz dni i wydarzenia: `$app.findRecordsByFilter("plan_days", 'pilgrimage = "' + id + '" && is_published = true', "date", 400, 0)` oraz `$app.findRecordsByFilter("events", 'pilgrimage = "' + id + '"', "starts_at", 2000, 0)`, a następnie odfiltruj wydarzenia, których dzień nie znajduje się na liście opublikowanych dni. Zbuduj **zwykłe obiekty JavaScript** (`{ id, title, type, startsAt, endsAt, updated, placeName, address, lat, lng, description, tips }`) — rekordów PocketBase nie przekazuj do `lib/ical.js`, bo moduł przestanie być testowalny w Node.
15. Nagłówki odpowiedzi sukcesu: `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: inline; filename="pielgrzymka-<slug>.ics"`, `Cache-Control: public, max-age=900`, `X-Robots-Tag: noindex`; treść zwróć przez `e.string(200, ics)`.
16. Dopisz `ICAL_TOKEN_SECRET=` do `.env.example` i wygeneruj wartość raz na środowisko: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Wartość produkcyjna trafia wyłącznie do `.env` na serwerze (AGENTS.md § 5) i do tabeli rotacji sekretów w `docs/architecture/operacje.md` § 9.
17. `packages/api-client/src/repositories/calendarRepo.ts`: `feedUrl(pilgrimageId)` woła `GET /api/ordynariat/ical/link/<id>` klientem z F-04 i zwraca `Result<string>` z pola `url`; mapowanie błędów jak w F-04 (`401` → `unauthorized`, `404` → `server` ze `status: 404`, `500` → `server`). Dopisz `calendarRepo` do eksportów `packages/api-client/src/index.ts`.
18. `useCalendarFeed.ts`: wystaw `feedUrl`, `loading`, `error`, `ensureFeedUrl(pilgrimageId)` (pobiera adres raz i trzyma go w pamięci komponentu — **nie** w `localStorage` ani w cache IndexedDB, bo adres zawiera token) oraz `copyFeedUrl()` korzystające z `navigator.clipboard.writeText` z obsługą odmowy uprawnienia (komunikat `calendar.copyFailed` w `v-snackbar`, bez `alert()` — audyt poz. 12). Obok adresu pokaż informację `calendar.refreshHint`: „Kalendarz odświeża plan co kilka godzin — najświeższy plan zawsze w aplikacji".
19. Uruchom testy i bramkę jakości: `node --test apps/api/tests/ical-generator.test.mjs`, `node --test apps/api/tests/ical-feed.test.mjs`, `npm run lint`, `npm run typecheck`, `npm run test:api`.

**Kontrakt / interfejsy:**
- `GET /api/ordynariat/ical/link/{pilgrimageId}` — wymaga zalogowania (`$apis.requireAuth()`); `200` z ciałem `{"url": string}`; `404` z ciałem `{"error":"ical.notPublished"}` gdy pielgrzymka nie istnieje albo nie ma statusu `published`; `500` z ciałem `{"error":"ical.secretMissing"}` gdy brak `ICAL_TOKEN_SECRET`; `500` z ciałem `{"error":"ical.baseUrlMissing"}` gdy `meta.appURL` jest puste.
- `GET /api/ordynariat/ical/{token}/feed.ics` — publiczny; `200` z `text/calendar; charset=utf-8`, `Content-Disposition: inline`, `Cache-Control: public, max-age=900`, `X-Robots-Tag: noindex`; `404` z pustym ciałem i `Cache-Control: no-store` dla tokenu nieprawidłowego i dla pielgrzymki bez statusu `published`; `500` z pustym ciałem, gdy brak sekretu.
- Zawartość feedu: wyłącznie wydarzenia pielgrzymki o `status = "published"`, należące do dni z `is_published = true`; wydarzenia z nieparsowalną datą są pomijane; kolejność według `starts_at`; bez danych kontaktowych i bez informacji o grupach.
- Eksport `apps/api/hooks/lib/ical.js`: `{ FALLBACK_DURATION_MINUTES, escapeText, foldLine, toUtcStamp, typeLabel, buildEvent, buildCalendar, tokenFor }`; `buildCalendar(input: { name: string; slug: string; events: ReadonlyArray<IcalEvent>; now: string }): string`; `IcalEvent = { id: string; title: string; type: string; startsAt: string; endsAt: string | null; updated: string; placeName: string | null; address: string | null; lat: number | null; lng: number | null; description: string | null; tips: ReadonlyArray<string> }`.
- `tokenFor(pilgrimageId: string, sign: (message: string) => string): string` — 32 znaki, alfabet `[A-Za-z0-9_-]`, deterministyczny, zależny od sekretu.
- `useCalendarFeed()` → `{ feedUrl: Ref<string | null>; loading: Ref<boolean>; error: Ref<AppError | null>; ensureFeedUrl(pilgrimageId: string): Promise<Result<string>>; copyFeedUrl(): Promise<Result<void>> }`.
- `calendarRepo.feedUrl(pilgrimageId: string): Promise<Result<string>>`.
- `data-testid`: `calendar-feed-url`, `calendar-feed-copy`, `calendar-feed-error`, `calendar-refresh-hint`.

**Testy (obowiązkowe):**
- `apps/api/tests/ical-generator.test.mjs` (uruchamiane przez `node --test`, **bez Dockera**; moduł ładowany przez `createRequire(import.meta.url)` z `../hooks/lib/ical.js`):
  (a) dwa wydarzenia → dokładnie dwa bloki `BEGIN:VEVENT`/`END:VEVENT`, `DTSTART:20270815T040000Z`, każda linia kończy się parą CRLF, a treść kończy się `END:VCALENDAR` z parą CRLF;
  (b) opis z polskimi znakami dłuższy niż 75 oktetów → każda linia fizyczna ma ≤ 75 oktetów, kontynuacje zaczynają się od spacji, a po rozwinięciu (usunięciu pary CRLF i spacji) tekst jest identyczny z wejściowym i nie zawiera znaku zastępczego (nie przecięto znaku wielobajtowego);
  (c) wydarzenie bez `endsAt` → `DTEND` = `DTSTART` + 60 minut;
  (d) `type: "mass"` → `SUMMARY:Msza — …` i `CATEGORIES:mass`; `type: "nieznany"` → `SUMMARY:Inne — …` i brak wyjątku;
  (e) tytuł ze znakami `,`, `;`, odwrotnym ukośnikiem i znakiem nowej linii → w pliku widoczne odpowiadające sekwencje escapowane;
  (f) `LAST-MODIFIED` jest równe znacznikowi `updated` przekazanego wydarzenia, a `SEQUENCE` wynosi 0;
  (g) token: `tokenFor("abc123", sign)` ma 32 znaki, wyłącznie znaki z `[A-Za-z0-9_-]`, jest równy wynikowi drugiego wywołania (determinizm) i różny dla innego `pilgrimageId` oraz dla innego sekretu;
  (h) **negatywny**: `startsAt: "nie-data"` → wydarzenie pominięte, brak `VEVENT`, kalendarz nadal zawiera `BEGIN:VCALENDAR` i `END:VCALENDAR` (brak wyjątku);
  (i) **negatywny (prywatność)**: feed zbudowany z wydarzenia zawierającego w opisie adres e-mail i numer telefonu uczestnika → w wyniku nie ma ciągu pasującego do wzorca e-mail ani do wzorca 9 cyfr (feed nie przenosi danych osobowych z opisu do kalendarza).
- `apps/api/tests/ical-feed.test.mjs` (uruchamiane przez `node --test` przeciwko kontenerowi API; helper `apps/api/tests/helpers/api.mjs` z B-06: `apiUrl()`, `asAdmin()`, `asUser()`, `createRecord()`):
  (a) token wyliczony dla opublikowanej pielgrzymki → `200`, nagłówek `content-type` zaczyna się od `text/calendar`, zbiór `UID` w odpowiedzi jest równy zbiorowi identyfikatorów wydarzeń tej pielgrzymki, a w treści **nie ma** tytułu wydarzenia drugiej pielgrzymki;
  (b) **negatywny**: token złożony z 32 znaków `a` → `404`, puste ciało, brak `BEGIN:VCALENDAR` i brak jakiegokolwiek tytułu wydarzenia;
  (c) **negatywny**: poprawnie wyliczony token dla pielgrzymki w statusie `draft` → `404` i brak danych;
  (d) **negatywny**: `ICAL_TOKEN_SECRET` nieustawiony (kontener bez zmiennej) → `500` i puste ciało;
  (e) `GET /api/ordynariat/ical/link/<id>` bez nagłówka `Authorization` → `401` i brak adresu feedu.
- Komendy i wynik oczekiwany: `node --test apps/api/tests/ical-generator.test.mjs` → wszystkie przypadki zielone, bez Dockera; `npm run test:api` (skrypt z B-06) → zielone także przypadki (b)–(e), wymaga uruchomionego kontenera `api`.

**Kryteria akceptacji:**
- [ ] Feed zwraca wyłącznie wydarzenia jednej, opublikowanej pielgrzymki — test (a) porównuje zbiór `UID` z rekordami w bazie.
- [ ] Zły token, pielgrzymka `draft` i brak sekretu nie ujawniają niczego: `404`/`500` z pustym ciałem (testy b–d).
- [ ] Wszystkie godziny w pliku są w UTC z sufiksem `Z`; w kodzie nie ma konwersji na czas lokalny po stronie serwera (ADR-0005 § 8).
- [ ] Typ wydarzenia jest widoczny w treści: `SUMMARY` z polską etykietą i `CATEGORIES` z wartością z bazy.
- [ ] Feed nie zawiera danych osobowych (test (i) przechodzi), a adres nie jest indeksowany (`X-Robots-Tag: noindex`).
- [ ] Subskrypcja działa w Google Calendar i Apple Calendar, a po zmianie godziny wydarzenia w panelu kolejne odświeżenie feedu pokazuje nową godzinę i nowe `LAST-MODIFIED` (dowód: zrzuty ekranu przed i po).
- [ ] `useCalendarFeed` nie zapisuje adresu feedu w `localStorage` ani w cache IndexedDB (adres zawiera token).

**Dowód wykonania (wymagany w PR):**
- `node --test apps/api/tests/ical-generator.test.mjs` → wklejony wynik z liczbą przypadków (widoczne (h) i (i)).
- `npm run test:api` → wklejony wynik z widocznymi przypadkami negatywnymi (b), (c) i (d).
- `curl.exe -i "http://localhost:8090/api/ordynariat/ical/<token>/feed.ics"` → wklejone nagłówki (`200`, `text/calendar`) i pierwsze 15 linii treści.
- `curl.exe -i "http://localhost:8090/api/ordynariat/ical/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feed.ics"` → wklejone `404` i puste ciało.
- Zrzut ekranu Google Calendar (sekcja „Inne kalendarze") i Apple Calendar z wydarzeniami pielgrzymki.

**ADR:** ADR-0005 § 8 (UTC w bazie, prezentacja w czasie lokalnym), ADR-0002 § 4 (logika spoza CRUD w `apps/api/hooks/*.pb.js`), ADR-0010 § 2 (minimalizacja — feed bez danych osobowych), AGENTS.md § 5 (sekret wyłącznie w `.env`). Nowy ADR nie jest wymagany: nie zmieniamy modelu danych, kolekcji ani reguł dostępu, a token jest wartością wyliczaną, nie polem przechowywanym (B-03 nie dodaje pola tokenu).

**Ryzyka / uwagi:** Token w adresie jest sekretem — nie loguj go i nie wklejaj adresu feedu do zgłoszeń; dla ścieżki `/api/ordynariat/ical/` zgłoś w D-04 potrzebę wyłączenia lub maskowania logowania w Caddy. Rotacja `ICAL_TOKEN_SECRET` unieważnia wszystkie subskrypcje (użytkownik musi dodać kalendarz ponownie) — musi to być opisane w `docs/architecture/operacje.md` § 9. Plik `lib/ical.js` pozostaje CommonJS, bo tak ładują moduły hooki PocketBase — nie zamieniaj go na ESM, a katalogu `apps/api` nie dodawaj do `workspaces` (ADR-0001 dotyczy paczek, nie runtime'u PocketBase). Wartości `events.type` pochodzą z modelu danych (`departure`, `mass`, …) i tak tworzy je B-04, a kontrakt `EventType` w `docs/backlog/epiki/E2-frontend-pielgrzym.md` (F-03) używa wartości polskich (`pobudka`, `msza`, …) — **jedno z tych źródeł musi zostać poprawione przed implementacją**; słownik etykiet w `ical.js` jest miejscem, w którym rozjazd się ujawni. Zalecenie: w bazie wartości z modelu danych, po polsku tylko etykiety w interfejsie (klucze `eventType.*` z F-12). Nie dodawaj własnego limitera żądań dla feedu: dane są publiczne, wbudowany limiter PocketBase kluczuje po adresie IP i jest domyślnie wyłączony (ADR-0011 § 4), a jego włączenie dla tej trasy karałoby wszystkich pielgrzymów dzielących jedno WiFi. Nie dodawaj zależności `ics`/`ical-generator` — hooki PocketBase nie mają npm, a generator to około 120 linii własnego kodu. Iteracja po pielgrzymkach przy wyszukiwaniu tokenu jest akceptowalna do około 500 pielgrzymek; powyżej tego progu potrzebne jest pole z tokenem w bazie, co wymaga migracji i ADR-a.

**Rozmiar:** L

---

## C-02 — Dodanie pojedynczego wydarzenia do kalendarza: plik `.ics` i Google Calendar

**Cel:** w widoku wydarzenia (`/plan/:id`, F-13) pojawia się przycisk „Dodaj do kalendarza", który pozwala pobrać plik `.ics` z jednym wydarzeniem (trasa serwerowa korzystająca z tego samego generatora co feed z C-01) albo otworzyć gotowy formularz Google Calendar z tytułem, godzinami, miejscem i opisem.

**Kontekst:** widok wydarzenia powstaje w E2 (`F-13`, `apps/web/src/features/plan/views/EventView.vue`) i pokazuje `startAt`/`endAt`, `placeName`, `address`, `lat`/`lng`, opis, wskazówki, kontakt i grupy. Prototyp nie miał żadnej integracji z kalendarzem: jedynym wyjściem poza aplikację był link do OpenStreetMap (`legacy/pielgrzym-vue/src/views/EventView.vue:29-32`), a „Pobierz pełny plan (PDF)" to `window.print()` (`legacy/pielgrzym-vue/src/views/PlanView.vue:16,26`, `docs/recon/01-frontend-audit.md` poz. 11). Google Calendar przyjmuje wydarzenie przez adres `https://calendar.google.com/calendar/render?action=TEMPLATE&...`; parametry budujemy przez `URLSearchParams`, żeby znaki `&`, `#` i polskie znaki diakrytyczne nie psuły zapytania. Reguła czasu trwania musi być identyczna po obu stronach (serwer i klient), dlatego stała trafia do `packages/shared`, a test pilnuje jej zgodności z `FALLBACK_DURATION_MINUTES` w `apps/api/hooks/lib/ical.js`. Link do Google jest usługą zewnętrzną — dane wydarzenia opuszczają nasz system wyłącznie po kliknięciu użytkownika (AGENTS.md § 5, ADR-0010 § 10).

**Zależy od:** C-01, F-13

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/plan/components/AddToCalendarButton.vue` | przycisk z menu: pobierz `.ics`, dodaj do Google Calendar |
| utwórz | `apps/web/src/features/plan/utils/googleCalendarLink.ts` | `buildGoogleCalendarUrl(event, calendarName)` przez `URLSearchParams` |
| zmień | `apps/web/src/features/plan/views/EventView.vue` | umieszczenie przycisku w sekcji akcji obok „Nawiguj" (F-13) |
| zmień | `apps/web/src/features/plan/composables/useCalendarFeed.ts` | `eventIcsUrl(eventId)` oraz `ensureFeedUrl` dla bieżącej pielgrzymki |
| zmień | `apps/api/hooks/icalFeed.pb.js` | trasa `GET /api/ordynariat/ical/{token}/event/{eventId}.ics` (jedno `VEVENT`) |
| zmień | `packages/shared/src/constants/limits.ts` | `EVENT_FALLBACK_DURATION_MINUTES = 60` |
| zmień | `apps/web/src/locales/pl.json` | klucze `calendar.addToCalendar`, `calendar.downloadIcs`, `calendar.google`, `calendar.googleNotice`, `calendar.assumedDuration`, `calendar.feedUnavailable` |
| utwórz | `apps/web/src/features/plan/utils/__tests__/googleCalendarLink.spec.ts` | test budowy adresu Google Calendar |
| utwórz | `apps/web/src/features/plan/__tests__/addToCalendarButton.spec.ts` | test komponentu |
| utwórz | `apps/api/tests/ical-event.test.mjs` | test trasy pojedynczego wydarzenia (jedno `VEVENT`, przypadki negatywne) |
| utwórz | `tests/unit/calendar/fallbackDuration.spec.ts` | spójność stałej czasu trwania między serwerem a klientem |
| utwórz | `tests/e2e/calendar-download.spec.ts` | E2E: pobranie pliku `.ics` z widoku wydarzenia (rodzina testów z T-10) |

**Jak to zrobić (kroki):**
1. W `apps/api/hooks/icalFeed.pb.js` dodaj trasę `GET /api/ordynariat/ical/{token}/event/{eventId}.ics` z tą samą walidacją co feed z C-01: brak `ICAL_TOKEN_SECRET` → `500` i puste ciało, token niepasujący do żadnej opublikowanej pielgrzymki → `404` i puste ciało.
2. Wydarzenie musi należeć do pielgrzymki wskazanej tokenem (pole `events.pilgrimage`) i mieć dzień z `is_published = true`; w przeciwnym razie `404` i puste ciało — nigdy nie zwracaj wydarzenia innej pielgrzymki ani wydarzenia z nieopublikowanego dnia.
3. Treść odpowiedzi: `buildCalendar({ name: <tytuł wydarzenia>, slug: <slug wydarzenia>, events: [event], now })` — dokładnie jedno `VEVENT`. Nagłówki: `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="wydarzenie-<slug>.ics"`, `Cache-Control: private, max-age=300`, `X-Robots-Tag: noindex`. W feedzie (C-01) `Content-Disposition` pozostaje `inline` — inaczej aplikacje kalendarza odmówią subskrypcji.
4. Dodaj `EVENT_FALLBACK_DURATION_MINUTES = 60` do `packages/shared/src/constants/limits.ts`; w `apps/api/hooks/lib/ical.js` pozostaje `FALLBACK_DURATION_MINUTES = 60` z komentarzem wskazującym stałą z `packages/shared` (JSVM nie importuje TypeScriptu — to jedyne miejsce, w którym wartość jest powtórzona, i pilnuje go test z kroku 11).
5. `googleCalendarLink.ts`: `buildGoogleCalendarUrl(event: Event, calendarName: string): string` — bazowy adres `https://calendar.google.com/calendar/render` i parametry `action=TEMPLATE`, `text=<tytuł>`, `dates=<start>/<end>` w UTC w formacie `YYYYMMDDTHHMMSSZ`, `location=<placeName>, <address>` (pominięty, gdy oba puste), `details` z opisem, wskazówkami i nazwą pielgrzymki w osobnych liniach. Wszystko przez `new URLSearchParams({...})` i złożenie adresu z jego `toString()` — bez ręcznego sklejania stringów. Opis nie zawiera danych kontaktowych ani informacji o grupach (ta sama minimalizacja co w C-01).
6. Czas końca: `endsAt`, a gdy brak — `startAt + EVENT_FALLBACK_DURATION_MINUTES` (ta sama reguła co w `buildEvent` na serwerze).
7. `AddToCalendarButton.vue`: `v-btn` z `data-testid="event-add-calendar"` otwierający `v-menu` z dwiema pozycjami: `event-add-calendar-ics` (element `a` z `:href="icsUrl"` i atrybutem `download`, pobranie bez nawigacji w SPA — ADR-0007) oraz `event-add-calendar-google` (element `a` z `:href="googleUrl"`, `target="_blank"` i `rel="noopener noreferrer"`). Gdy `icsUrl === null` (adres feedu jeszcze się nie wczytał), pozycja `.ics` jest nieaktywna z podpowiedzią `calendar.feedUnavailable`, a komponent **nie** wykonuje żadnego żądania w trakcie renderowania.
8. Gdy wydarzenie nie ma `endsAt`, pokaż pod menu informację `calendar.assumedDuration` („Przyjęto czas trwania 1 godzina") — użytkownik musi widzieć, że to założenie prezentacyjne, a nie dana z planu.
9. RODO: pod pozycją Google umieść widoczną informację `calendar.googleNotice` („Otworzy się Google Calendar — dane wydarzenia zostaną przesłane do Google") i nigdy nie otwieraj tego adresu automatycznie ani nie pobieraj go w tle (żadnego `fetch`, `prefetch` ani odnośnika `preconnect` do `calendar.google.com`).
10. W `EventView.vue` (F-13) wstaw `AddToCalendarButton` z propsami `event`, `ics-url` (z `eventIcsUrl(event.id)`) i `google-url` (z `buildGoogleCalendarUrl(event, pilgrimageName)`) w sekcji akcji; gdy `useEventById` zwraca `found === false`, przycisk się nie renderuje (stan `event-not-found` z F-13 pozostaje bez zmian).
11. Dodaj klucze i18n, napisz testy z sekcji niżej i uruchom bramkę: `npm run lint`, `npm run typecheck`, `npm run test -w @ordynariat/web -- calendar`, `node --test apps/api/tests/ical-event.test.mjs`, `npx playwright test tests/e2e/calendar-download.spec.ts`.

**Kontrakt / interfejsy:**
- `GET /api/ordynariat/ical/{token}/event/{eventId}.ics` → `200` z `Content-Type: text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="wydarzenie-<slug>.ics"` i dokładnie jednym `VEVENT`; `404` z pustym ciałem dla tokenu nieprawidłowego, wydarzenia spoza pielgrzymki wskazanej tokenem, wydarzenia w nieopublikowanym dniu oraz nieistniejącego `eventId`; `500` z pustym ciałem bez `ICAL_TOKEN_SECRET`.
- `buildGoogleCalendarUrl(event: Event, calendarName: string): string` — `dates` zawsze w UTC z sufiksem `Z`; brak `endsAt` → `+ EVENT_FALLBACK_DURATION_MINUTES`; brak miejsca → parametr `location` nie występuje w adresie.
- `AddToCalendarButton` props: `{ event: Event; icsUrl: string | null; googleUrl: string }`; komponent nie zna repozytoriów, store'ów ani klienta API (dane dostaje w propsach).
- `useCalendarFeed().eventIcsUrl(eventId: string): string | null` — `null`, dopóki `feedUrl` nie został pobrany.
- `EVENT_FALLBACK_DURATION_MINUTES = 60` w `packages/shared/src/constants/limits.ts` = `FALLBACK_DURATION_MINUTES` w `apps/api/hooks/lib/ical.js`.
- `data-testid`: `event-add-calendar`, `event-add-calendar-ics`, `event-add-calendar-google`, `calendar-google-notice`, `calendar-assumed-duration`.

**Testy (obowiązkowe):**
- `apps/web/src/features/plan/utils/__tests__/googleCalendarLink.spec.ts`:
  (a) wydarzenie od `2027-08-15T04:00:00.000Z` do `2027-08-15T05:30:00.000Z` → `new URL(...).searchParams.get('dates')` zwraca `20270815T040000Z/20270815T053000Z`;
  (b) brak `endsAt` → koniec = start + 60 minut;
  (c) **negatywny**: tytuł `Msza & "święto" #1` i opis ze znakiem nowej linii → adres parsuje się przez `new URL(...)`, `searchParams.get('text')` zwraca dokładnie oryginalny tytuł, a `searchParams.get('details')` — opis z zachowanym podziałem linii (żaden znak nie został zgubiony ani zinterpretowany jako parametr);
  (d) brak `placeName` i `address` → `searchParams.has('location') === false`;
  (e) **negatywny (prywatność)**: adres nie zawiera wzorca e-mail ani numeru telefonu, nawet gdy wydarzenie ma kontakt w polach `contact*` (link budujemy bez tych pól).
- `apps/web/src/features/plan/__tests__/addToCalendarButton.spec.ts` (Vitest + `@vue/test-utils`, Vuetify):
  (a) renderuje dwie pozycje menu z poprawnymi wartościami `href` (`icsUrl`, `googleUrl`);
  (b) link Google ma `target="_blank"` i `rel="noopener noreferrer"`, a informacja `calendar-google-notice` jest widoczna;
  (c) wydarzenie bez `endsAt` pokazuje `calendar-assumed-duration`;
  (d) **negatywny**: `icsUrl === null` → pozycja `.ics` jest nieaktywna, nie ma atrybutu `href`, a MSW odnotowuje **zero** żądań sieciowych.
- `apps/api/tests/ical-event.test.mjs` (przez `node --test`, helper z B-06): (a) poprawne wydarzenie → `200`, `text/calendar`, dokładnie jedno `BEGIN:VEVENT`; (b) **negatywny**: `eventId` z innej pielgrzymki → `404` i brak `VEVENT`; (c) **negatywny**: nieistniejący `eventId` → `404` i puste ciało.
- `tests/unit/calendar/fallbackDuration.spec.ts`: `EVENT_FALLBACK_DURATION_MINUTES` z `packages/shared` jest równa `FALLBACK_DURATION_MINUTES` z `apps/api/hooks/lib/ical.js` i obie wynoszą 60; test kończy się błędem, gdy którakolwiek wartość się zmieni.
- `tests/e2e/calendar-download.spec.ts` (Playwright, selektory `data-testid`, zakaz `waitForTimeout`):
  (a) po wejściu na `/plan/:id` i kliknięciu `event-add-calendar-ics` pobranie ma nazwę kończącą się `.ics`, a odpowiedź ma `content-type` zaczynający się od `text/calendar`; treść pliku zawiera `BEGIN:VCALENDAR`, `SUMMARY:` z tytułem wydarzenia i `DTSTART:` w UTC;
  (b) **negatywny**: adres `.ics` z `eventId` podmienionym na identyfikator wydarzenia innej pielgrzymki zwraca `404` i nie zawiera żadnego `VEVENT` (żądanie wykonane przez `request.get`, bez interfejsu).
- Komendy i wynik oczekiwany: `npm run test -w @ordynariat/web -- calendar` → zielone testy komponentu i adresu Google (widoczny przypadek negatywny); `node --test apps/api/tests/ical-event.test.mjs` → zielone, w tym (b) i (c); `npx playwright test tests/e2e/calendar-download.spec.ts` → pobrany plik ma typ `text/calendar` i zawiera wydarzenie.

**Kryteria akceptacji:**
- [ ] Pobrany plik ma `Content-Type: text/calendar` i dokładnie jedno wydarzenie (polecenie `grep -c "BEGIN:VEVENT"` zwraca 1).
- [ ] Adres Google Calendar zawiera tytuł, zakres czasu w UTC i miejsce; żaden znak specjalny nie psuje zapytania, a w adresie nie ma danych kontaktowych.
- [ ] Żadne żądanie do `calendar.google.com` nie powstaje bez kliknięcia użytkownika (weryfikacja w teście komponentu: zero żądań przed kliknięciem).
- [ ] Przyjęty czas trwania jest widoczny w interfejsie, gdy wydarzenie nie ma godziny końca.
- [ ] Przycisk nie renderuje się, gdy wydarzenie nie istnieje (stan `event-not-found` z F-13 działa bez zmian).
- [ ] Reguła czasu trwania (60 minut) jest identyczna po stronie serwera i klienta (test spójności przechodzi).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- calendar` → wklejony wynik z widocznym przypadkiem negatywnym.
- `npx playwright test tests/e2e/calendar-download.spec.ts` → wklejony wynik z widocznym przypadkiem negatywnym.
- `curl.exe -i -o wydarzenie.ics "http://localhost:8090/api/ordynariat/ical/<token>/event/<eventId>.ics"` → wklejone nagłówki oraz treść pliku z jednym `VEVENT`.
- Zrzut ekranu widoku wydarzenia z otwartym menu „Dodaj do kalendarza" oraz zrzut ekranu wydarzenia widocznego w Google Calendar.

**ADR:** ADR-0007 (pobranie pliku nie może nawigować aplikacji SPA), ADR-0010 § 10 (dane opuszczają system wyłącznie po akcji użytkownika), AGENTS.md § 5 (zakaz wywołań do zewnętrznych usług bez zgody użytkownika). Nowy ADR nie jest wymagany: rozszerzamy istniejący kontrakt C-01 o jedną trasę i nie zmieniamy modelu danych.

**Ryzyka / uwagi:** Google Calendar jest usługą zewnętrzną — kliknięcie przekazuje jej dane wydarzenia, dlatego informacja w interfejsie jest obowiązkowa, a test pilnuje, że nic nie dzieje się automatycznie. `Content-Disposition: attachment` stosujemy wyłącznie w trasie pojedynczego wydarzenia; w feedzie pozostaje `inline` (C-01). Nie generuj pliku ICS po stronie klienta ani nie dodawaj biblioteki do budowania adresów Google — cały ICS powstaje na serwerze (jedna implementacja, jedno miejsce testów). Jeżeli `EventView.vue` z F-13 jeszcze nie istnieje, zadanie czeka — nie twórz widoku wydarzenia „po swojemu". Zależność `F-13` oznacza także, że przycisk musi działać dla wydarzenia bez współrzędnych (przycisk „Nawiguj" nieaktywny) i bez `endsAt`.

**Rozmiar:** M

---

## C-03 — Powiadomienia push o zmianie planu (wymaga ADR-0012)

**Cel:** pielgrzym, który wyraził zgodę, dostaje powiadomienie systemowe, gdy zmieni się plan jego pielgrzymki (nowe wydarzenie, zmiana godziny lub miejsca) — także wtedy, gdy aplikacja jest zamknięta; subskrypcje są zapisywane w kolekcji `push_subscriptions`, a wysyłka odbywa się w usłudze `push-worker`, ponieważ JSVM PocketBase nie potrafi policzyć szyfrowania Web Push (RFC 8291: ECDH + AES128GCM + podpis ES256, którego `$security` nie udostępnia).

**Kontekst:** service worker powstaje w E4 (`P-01`, `apps/web/vite.config.ts` z `VitePWA({ strategies: 'generateSW' })`), a `P-01` zapisuje wprost: „`generateSW` nie pozwala dopisać własnej logiki do SW — jeśli pojawi się taka potrzeba, przejście na `injectManifest` wymaga ADR-a". Powiadomienia push wymagają własnego handlera `push` w service workerze — dlatego **najpierw ADR-0012**. Prototyp nie miał żadnego mechanizmu powiadomień, a błędy zapisu w `localStorage` były połykane (`legacy/pielgrzym-vue/src/stores/library.js:19-25`, `docs/recon/01-frontend-audit.md` dług techniczny poz. 7) — o zmianie planu użytkownik dowiadywał się na miejscu zbiórki. Ograniczenie środowiska: `docs/recon/04-backend-eval.md` § 6 pkt 12 — JSVM nie ma npm, a `$security` daje AES oraz `hs256`, ale nie ECDH ani ES256, których wymaga VAPID; dlatego wysyłka działa w Node (`apps/push-worker`), a PocketBase wyłącznie zapisuje kolejkę. RODO: powiadomienia to nowy cel przetwarzania (identyfikator subskrypcji, znacznik i wersja zgody), a adres endpointu push jest danymi technicznymi powiązanymi z użytkownikiem — wymaga nowego wiersza w `docs/architecture/rodo.md` § 2 i § 4, w tym samym PR-ze co ADR (ADR-0010 pkt 11). iOS: Web Push działa **wyłącznie** w PWA dodanej do ekranu głównego (iOS/iPadOS 16.4+) i tylko po uruchomieniu z ikony; w karcie Safari oraz na iOS starszym niż 16.4 powiadomienia nie działają (ADR-0005, „Neutralne": „PWA na iOS ma ograniczenia (brak pełnego wsparcia powiadomień push, inne limity storage) — akceptujemy, aplikacja działa, tylko bez powiadomień"). E1 nie tworzy kolekcji subskrypcji (B-05 obejmuje `user_points`, `favorites`, `access_logs` i `email_messages`), więc kolekcje powstają w tym zadaniu.

**Zależy od:** P-01, F-04, F-20, D-01, B-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `docs/adr/0012-powiadomienia-push.md` | **decyzja przed kodem** (wzór `docs/adr/0000-szablon.md`): kolekcje, `injectManifest`, VAPID, usługa `push-worker`, odrzucone alternatywy |
| zmień | `docs/adr/README.md` | wiersz indeksu dla ADR-0012 |
| zmień | `docs/architecture/model-danych.md` | sekcje kolekcji `push_subscriptions` i `push_outbox` |
| zmień | `docs/architecture/rodo.md` | nowy cel przetwarzania, zgoda na powiadomienia, retencja, odbiorcy (dostawcy push) |
| utwórz | `apps/api/migrations/1751001000_push_notifications.js` | kolekcje `push_subscriptions` i `push_outbox`, reguły dostępu, unikalny indeks na `endpoint` |
| utwórz | `apps/api/hooks/pushNotifications.pb.js` | hook na zmianę wydarzenia dopisujący wiersz do `push_outbox` (bez wysyłki) |
| utwórz | `apps/web/src/pwa/sw.ts` | źródło service workera dla `injectManifest`: Workbox z `P-03` oraz handlery `push` i `notificationclick` |
| zmień | `apps/web/vite.config.ts` | `VitePWA({ strategies: 'injectManifest', srcDir: 'src/pwa', filename: 'sw.ts' })` |
| utwórz | `apps/web/src/pwa/push.ts` | wsparcie, zgoda, `pushManager.subscribe`, zapis i usunięcie subskrypcji, detekcja iOS |
| utwórz | `apps/web/src/features/settings/components/PushToggle.vue` | przełącznik powiadomień, tekst zgody, komunikat o ograniczeniu iOS |
| zmień | `apps/web/src/features/settings/views/SettingsView.vue` | umieszczenie przełącznika (F-20) |
| utwórz | `packages/api-client/src/repositories/pushSubscriptionsRepo.ts` | `subscribe`, `unsubscribe`, `listMine` |
| utwórz | `apps/push-worker/package.json`, `apps/push-worker/src/index.mjs` | usługa wysyłki: pętla po `push_outbox`, grupowanie po pielgrzymce, `web-push`, czyszczenie wygasłych subskrypcji |
| zmień | `package.json` | tablica `workspaces` zawiera `apps/push-worker` |
| zmień | `infra/docker/docker-compose.yml` | usługa `push-worker` zależna od `api` |
| zmień | `.env.example`, `apps/web/.env.example` | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PB_WORKER_EMAIL`, `PB_WORKER_PASSWORD`, `VITE_VAPID_PUBLIC_KEY` |
| utwórz | `apps/push-worker/tests/worker.test.mjs` | testy wysyłki przez wstrzyknięte zależności (bez sieci) |
| zmień | `apps/api/tests/access-rules.test.mjs` | macierz reguł dla dwóch nowych kolekcji (zasada z B-06: nowa kolekcja z danymi osobowymi wchodzi do tej listy) |
| utwórz | `apps/web/src/pwa/__tests__/push.spec.ts`, `apps/web/src/pwa/__tests__/sw.spec.ts` | testy zgody, subskrypcji i handlerów service workera |
| utwórz | `apps/web/src/features/settings/__tests__/pushToggle.spec.ts` | test komponentu (iOS, brak zgody, wyłączenie) |

**Jak to zrobić (kroki):**
1. **Krok blokujący:** sprawdź, czy istnieje `docs/adr/0012-powiadomienia-push.md` ze statusem `Zatwierdzony` i wierszem w `docs/adr/README.md`. Jeśli nie — **zatrzymaj zadanie**, zgłoś brak ADR-a i nie pisz kodu (AGENTS.md § 10.1 i § 13 pkt 1). ADR musi rozstrzygnąć co najmniej: nazwy i pola kolekcji, przejście z `generateSW` na `injectManifest`, zarządzanie kluczami VAPID, usługę `push-worker`, zależność `web-push` (wraz z odpowiedzią na trzy pytania z AGENTS.md § 7) oraz odrzucone alternatywy (FCM, OneSignal — zewnętrzny podmiot przetwarzający i transfer poza EOG).
2. ADR-0012, wiersz w indeksie ADR, nowe sekcje w `docs/architecture/model-danych.md` oraz wiersze w `docs/architecture/rodo.md` (§ 2 rejestr czynności, § 4 zgody, § 5 retencja, § 9 odbiorcy) publikujesz **jednym commitem `docs(adr): 0012 powiadomienia push` przed pierwszym commitem z kodem** (ADR-0010 pkt 11).
3. Migracja `apps/api/migrations/1751001000_push_notifications.js` (numer większy niż `1751000400_access_rules.js` z B-06; kolejne migracje w repozytorium używają numerów dziesięciocyfrowych): kolekcja `push_subscriptions` z polami `user` (relation do `users`, wymagane), `pilgrimage` (relation do `pilgrimages`, wymagane), `endpoint` (text, wymagane, unikalny indeks), `p256dh` (text, wymagane), `auth` (text, wymagane), `user_agent` (text, opcjonalne), `consent_version` (text, wymagane), `consent_at` (date, wymagane) oraz kolekcja `push_outbox` z polami `pilgrimage` (relation, wymagane), `event` (relation do `events`, opcjonalne), `title` (text, wymagane), `body` (text, wymagane), `url` (text, wymagane), `attempts` (number, domyślnie 0), `last_error` (text), `sent_at` (date).
4. Reguły dostępu w tej samej migracji: `push_subscriptions` — list, view, create, update i delete wyłącznie dla `user = @request.auth.id`; `push_outbox` — brak dostępu z API dla roli `user` (reguły puste), zapis wyłącznie przez hook, a odczyt i aktualizacja przez konto techniczne workera. Dopisz oba wiersze do tabeli reguł w `apps/api/README.md` (kontrakt z B-06) i rozszerz `apps/api/tests/access-rules.test.mjs` o przypadki negatywne — to reguły z danymi osobowymi, więc test jest obowiązkowy (AGENTS.md § 9.2).
5. Hook `apps/api/hooks/pushNotifications.pb.js`: `onRecordAfterUpdateSuccess` (oraz `onRecordAfterCreateSuccess`) na kolekcji `events` — jeżeli pielgrzymka ma `status = "published"` i zmieniło się `starts_at`, `ends_at`, `place_name`, `address` albo `title`, wstaw rekord do `push_outbox` (`title` równe `Zmiana planu`, `body` równe godzinie i tytułowi wydarzenia, `url` równy `/plan/<eventId>`). Cały zapis opakuj w `try/catch` i loguj przez `$app.logger().error(...)` — wyjątek w hooku **nie może** przerwać zapisu wydarzenia ani zwrócić błędu organizatorowi.
6. `apps/push-worker/package.json`: nazwa `@ordynariat/push-worker`, `private: true`, `type: module`, skrypty `start` (`node src/index.mjs`) i `test` (`node --test tests/`), zależności `web-push` (wersja przypięta, bez znaku daszka) i `pocketbase` (ta sama wersja co w `packages/api-client`). Dopisz `apps/push-worker` do tablicy `workspaces` w `package.json` w katalogu głównym i uruchom `npm install`.
7. `apps/push-worker/src/index.mjs`: wyeksportuj `runOnce({ client, sender, logger, now })` (wszystkie zależności wstrzykiwane — dzięki temu test nie potrzebuje sieci ani mocków modułów) oraz uruchom pętlę co 60 s tylko wtedy, gdy plik został wywołany bezpośrednio (`import.meta.url` porównane z `process.argv[1]`). Przebieg: (a) pobierz niewysłane wiersze `push_outbox` (filtr na puste `sent_at`, sortowanie po `created`); (b) zgrupuj je po pielgrzymce i ogranicz do jednego powiadomienia na pielgrzymkę na 15 minut; (c) dla każdej grupy pobierz `push_subscriptions` i wyślij **jedno** powiadomienie przez `sender.sendNotification(subscription, JSON.stringify(payload), { TTL: 43200, vapidDetails })`; (d) oznacz zgrupowane wiersze jako wysłane (`sent_at`), a przy błędzie zwiększ `attempts` i zapisz `last_error` (ponowna próba w następnym przebiegu, maksymalnie 5 prób); (e) subskrypcje, które zwróciły `404` lub `410`, usuń z `push_subscriptions`; (f) obsłuż flagę `--once` wykonującą dokładnie jeden przebieg; (g) całość w `try/catch`, żeby pojedynczy błąd nie zabił procesu.
8. Kontrakt ładunku powiadomienia: `{ "title": "Zmiana planu", "body": "<liczba zmian> zmian w planie pielgrzymki", "url": "/plan/<eventId>", "tag": "plan-<pilgrimageId>" }` — JSON w UTF-8, **bez danych osobowych** (żadnych imion uczestników, numerów telefonu, adresów e-mail ani danych o zdrowiu); `tag` sprawia, że nowsze powiadomienie zastępuje starsze (użytkownik nie dostaje lawiny przy zapisie kilku wydarzeń).
9. `apps/web/src/pwa/sw.ts` (tryb `injectManifest`): zaimportuj `precacheAndRoute`, `cleanupOutdatedCaches` i `registerRoute` z Workboxa i przenieś **bez zmian funkcjonalnych** reguły runtime caching z `P-03`; dodaj `self.addEventListener("push", ...)` (parsowanie `event.data.text()` w `try/catch`; przy uszkodzonym ładunku pokaż powiadomienie z tekstem zapasowym i nie rzucaj wyjątku) oraz `self.addEventListener("notificationclick", ...)` (wywołanie `clients.openWindow(data.url)` i zamknięcie powiadomienia).
10. `apps/web/vite.config.ts`: przełącz `VitePWA` na tryb `injectManifest` (`srcDir: "src/pwa"`, `filename: "sw.ts"`, `registerType: "prompt"`, `injectManifest.globPatterns` z rozszerzeniami js, css, html, woff2, png, svg i webmanifest), usuń konfigurację `workbox` z trybu `generateSW` i sprawdź, że `dist/sw.js` nadal zawiera precache oraz reguły `P-03` (test offline z `T-11` musi przechodzić).
11. `apps/web/src/pwa/push.ts`: `isPushSupported()` (sprawdza obecność `serviceWorker` w `navigator`, `PushManager` w `window` i `Notification` w `window`), `getPushPermissionState()`, `subscribeToPush(pilgrimageId, consentVersion)` (żądanie zgody **wyłącznie po geście użytkownika**, `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(import.meta.env.VITE_VAPID_PUBLIC_KEY) })`, zapis przez `pushSubscriptionsRepo.subscribe(...)`), `unsubscribeFromPush()` (usuwa rekord w bazie **i** woła `subscription.unsubscribe()`) oraz `isIosWithoutStandalone()` (test na `iPad`, `iPhone` lub `iPod` w `navigator.userAgent` i brak trybu `display-mode: standalone`).
12. `pushSubscriptionsRepo.ts`: `subscribe(input: PushSubscriptionInput): Promise<Result<PushSubscriptionRecord>>` (zapis typu upsert po `endpoint` — ponowne włączenie na tym samym urządzeniu nie tworzy drugiego wiersza), `unsubscribe(endpoint: string): Promise<Result<void>>`, `listMine(): Promise<Result<PushSubscriptionRecord[]>>`; dopisz eksport w `packages/api-client/src/index.ts`; dane osobowe nie przechodzą przez cache (ADR-0005 pkt 2).
13. `PushToggle.vue`: `v-switch` z `data-testid="push-toggle"`, tekst zgody `calendar.pushConsent` i link do klauzuli pielgrzymki (`pilgrimages.privacy_policy_url`), zgoda zapisywana ze znacznikiem `consent_at` i wersją `consent_version`. Gdy `isIosWithoutStandalone()` zwraca prawdę → przełącznik nieaktywny z instrukcją `calendar.pushIosInstall` („Dodaj aplikację do ekranu głównego, aby włączyć powiadomienia") i **żadnym** wywołaniem `Notification.requestPermission()`; gdy brak wsparcia → sekcja ukryta. Wyłączenie przełącznika usuwa subskrypcję z bazy (wycofanie zgody bez kontaktu z organizatorem — ADR-0010 § 4 pkt 5).
14. `infra/docker/docker-compose.yml`: usługa `push-worker` (budowana z `apps/push-worker`, `depends_on` z `api`, `restart: unless-stopped`, limit pamięci jak w pozostałych usługach, zmienne `VAPID_*` i `PB_WORKER_*` z `.env`). Uzupełnij `.env.example` i `apps/web/.env.example`; klucze VAPID wygeneruj raz poleceniem `npx web-push generate-vapid-keys` i trzymaj wyłącznie w `.env` na serwerze (AGENTS.md § 5). Brak kluczy oznacza funkcję wyłączoną, a nie błąd startu aplikacji.
15. Uruchom testy i bramkę: `node --test apps/push-worker/tests/`, `npm run test:api`, `npm run test -w @ordynariat/web -- push`, `npm run lint`, `npm run typecheck`, `npm run build`.

**Kontrakt / interfejsy:**
- Kolekcja `push_subscriptions`: `{ user, pilgrimage, endpoint, p256dh, auth, user_agent, consent_version, consent_at, created, updated }`; reguły dostępu wyłącznie dla właściciela rekordu (`user = @request.auth.id`); unikalny indeks na `endpoint`.
- Kolekcja `push_outbox`: `{ pilgrimage, event, title, body, url, attempts, last_error, sent_at, created }`; worker wysyła wyłącznie wiersze z pustym `sent_at`; reguły nie dopuszczają dostępu roli `user`.
- Worker: `node apps/push-worker/src/index.mjs` (pętla co 60 s) oraz `node apps/push-worker/src/index.mjs --once` (jeden przebieg — używane w testach i w dowodzie wykonania); log końcowy w formacie `outbox=<n> sent=<n> subscriptions=<n> failed=<n>`.
- `runOnce({ client, sender, logger, now }): Promise<{ outbox: number; sent: number; subscriptions: number; failed: number }>` — jedyna funkcja wykonująca pracę; pętla i wejście CLI są cienką otoczką.
- Ładunek push: `{ title: string; body: string; url: string; tag: string }`, `tag` równy `plan-<pilgrimageId>`, `TTL` równy 43200 s, maksymalnie jedno powiadomienie na pielgrzymkę na 15 minut.
- Zmienne środowiskowe: `VITE_VAPID_PUBLIC_KEY` (build frontendu), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (worker), `PB_WORKER_EMAIL`, `PB_WORKER_PASSWORD` (konto techniczne workera).
- Service worker: `strategies: "injectManifest"`, źródło `apps/web/src/pwa/sw.ts`, artefakt `dist/sw.js`; reguły cache z `P-03` pozostają identyczne, a `registerType` pozostaje `prompt` (ADR-0005 pkt 5).
- Zgodność wsteczna: użytkownik bez subskrypcji nie odczuwa żadnej zmiany; brak zgody oznacza brak wiersza w `push_subscriptions` i brak wysyłki.
- `data-testid`: `push-toggle`, `push-denied`, `push-ios-install`.

**Testy (obowiązkowe):**
- `apps/push-worker/tests/worker.test.mjs` (`node --test`, zależności wstrzyknięte jako obiekty z licznikami — zero sieci):
  (a) 2 subskrypcje i 3 niewysłane wiersze jednej pielgrzymki → dokładnie jedno wywołanie `sender.sendNotification` **na subskrypcję**, treść zawiera liczbę zmian, wszystkie 3 wiersze mają niepuste `sent_at`;
  (b) subskrypcja zwracająca błąd z kodem `410` → rekord usunięty z `push_subscriptions`, przebieg kończy się bez wyjątku, a wiersz `push_outbox` jest oznaczony jako wysłany;
  (c) **negatywny**: `sendNotification` rzuca błąd dla jednej subskrypcji → `attempts` rośnie o 1, `last_error` zawiera komunikat, `sent_at` **pozostaje puste**, a drugi przebieg ponawia wysyłkę;
  (d) **negatywny**: pusty `push_outbox` → zero wywołań `sendNotification` i zero zapisów do bazy;
  (e) **negatywny (grupowanie)**: pięć edycji planu w ciągu 10 minut daje jedno powiadomienie z liczbą zmian, a nie pięć powiadomień;
  (f) **negatywny (prywatność)**: treść powiadomienia nie pasuje do wzorca e-mail, numeru telefonu ani nazwiska uczestnika.
- `apps/api/tests/access-rules.test.mjs` (rozszerzenie macierzy z B-06): (a) użytkownik A widzi i usuwa wyłącznie własne subskrypcje; (b) **negatywny**: użytkownik A nie widzi subskrypcji użytkownika B (ani na liście, ani po identyfikatorze) i nie może zapisać rekordu z polem `user` wskazującym B; (c) `push_outbox` nie jest czytelny ani zapisywalny dla roli `user` (odpowiedź nie zawiera żadnego rekordu).
- `apps/web/src/pwa/__tests__/push.spec.ts` (jsdom, zamockowane `navigator.serviceWorker`, `PushManager` i repozytorium):
  (a) `subscribeToPush` woła `pushManager.subscribe` z `userVisibleOnly: true` i kluczem VAPID ze zmiennej środowiskowej, a następnie zapisuje subskrypcję dokładnie raz;
  (b) **negatywny**: `Notification.requestPermission()` zwraca `denied` → zero wywołań `pushManager.subscribe` i zwrócony błąd o rodzaju `forbidden`;
  (c) `unsubscribeFromPush` woła `subscription.unsubscribe()` i usuwa rekord w bazie;
  (d) brak wsparcia (brak `PushManager`) → `isPushSupported()` zwraca `false` i żadna funkcja nie rzuca wyjątku.
- `apps/web/src/pwa/__tests__/sw.spec.ts`: zdarzenie `push` z poprawnym JSON → `showNotification` z `title`, `body` i `tag`; **negatywny**: zdarzenie `push` z ładunkiem równym `nie-json` → `showNotification` z tekstem zapasowym i bez wyjątku; `notificationclick` → `clients.openWindow` z adresem z `data.url`.
- `apps/web/src/features/settings/__tests__/pushToggle.spec.ts`: (a) na iOS bez trybu standalone przełącznik jest nieaktywny, widoczna jest instrukcja instalacji i nie ma wywołania `Notification.requestPermission`; (b) włączenie przełącznika zapisuje zgodę z `consentVersion`; (c) **negatywny**: wyłączenie przełącznika wywołuje `unsubscribe` dokładnie raz, nie wywołuje `subscribe` i nie zostawia wiersza w bazie.
- Komendy i wynik oczekiwany: `node --test apps/push-worker/tests/` → zielone, w tym (c), (d), (e) i (f); `npm run test -w @ordynariat/web -- push` → zielone testy zgody, subskrypcji, handlerów i przełącznika; `npm run test:api` → zielone reguły nowych kolekcji z widocznymi przypadkami negatywnymi.

**Kryteria akceptacji:**
- [ ] ADR-0012 istnieje, ma status `Zatwierdzony` i wiersz w `docs/adr/README.md`; bez tego kod nie powstał (sprawdzenie w pierwszym kroku zadania).
- [ ] Nowe kolekcje mają test reguł dostępu z przypadkiem negatywnym (użytkownik A nie widzi danych użytkownika B) i wiersze w tabeli reguł w `apps/api/README.md`.
- [ ] Zmiana godziny wydarzenia w panelu tworzy wiersz w `push_outbox`, a tryb `--once` wysyła dokładnie jedno powiadomienie na pielgrzymkę.
- [ ] Powiadomienie dociera na Androidzie z Chrome i na pulpicie (zrzut ekranu); na iOS widoczny jest komunikat o konieczności dodania aplikacji do ekranu głównego, zgodny z rzeczywistym zachowaniem systemu.
- [ ] Treść powiadomienia nie zawiera danych osobowych (test (f) przechodzi).
- [ ] Wyłączenie przełącznika usuwa subskrypcję z bazy i powiadomienia przestają docierać (dowód: nowe wiersze w `push_outbox` pozostają bez wysyłki po usunięciu jedynej subskrypcji).
- [ ] Reguły cache z `P-03` nadal działają po przejściu na `injectManifest` (test offline z `T-11` przechodzi).

**Dowód wykonania (wymagany w PR):**
- `npx web-push generate-vapid-keys` → wklejony **klucz publiczny** (klucza prywatnego nie wklejaj nigdy).
- `node --test apps/push-worker/tests/` → wklejony wynik z widocznymi przypadkami negatywnymi (c), (d) i (e).
- `docker compose exec push-worker node src/index.mjs --once` → wklejony log `outbox=3 sent=1 subscriptions=2 failed=0`.
- Zrzut ekranu powiadomienia na Androidzie albo w Chrome na pulpicie oraz zrzut ekranu przełącznika na iOS z komunikatem o instalacji PWA.
- `git log --oneline -2` → wklejony wynik pokazujący, że commit `docs(adr): 0012 powiadomienia push` poprzedza commit z implementacją.

**ADR:** **wymaga nowego ADR-0012 (powiadomienia push)** — nowe kolekcje (zmiana modelu danych), nowy cel przetwarzania danych osobowych (RODO), zmiana strategii service workera z `generateSW` na `injectManifest`, nowe sekrety VAPID i nowa zależność `web-push` (AGENTS.md § 10.1). Bez zatwierdzonego ADR-0012 kod nie powstaje.

**Ryzyka / uwagi:** **iOS** — powiadomienia działają wyłącznie w PWA dodanej do ekranu głównego (iOS/iPadOS 16.4+) i tylko po uruchomieniu z ikony; w Safari oraz na starszych systemach nie działają, więc interfejs musi to komunikować, a cała aplikacja musi działać poprawnie bez powiadomień (ADR-0005, „Neutralne"). Wysyłka nie może blokować zapisu wydarzenia: hook wyłącznie dopisuje wiersz do `push_outbox`, a cała komunikacja sieciowa dzieje się w `push-worker`. `web-push` jest zależnością spoza `packages/*` — w PR odpowiedz na trzy pytania z AGENTS.md § 7 (własna implementacja RFC 8291 to ECDH, AES128GCM i podpis ES256, czyli około 300 linii kryptografii, której nie da się utrzymywać w JSVM) i zapisz decyzję w ADR-0012. Endpointy push (FCM, Mozilla, Apple) są podmiotami trzecimi: ładunek jest szyfrowany end-to-end, ale adres endpointu i czas wysyłki są dla dostawcy widoczne — opisz to w `docs/architecture/rodo.md` § 9 i nigdy nie umieszczaj w powiadomieniu danych osobowych. `D-01` jest potrzebne, aby usługa `push-worker` działała w stacku; bez compose zadanie można zweryfikować wyłącznie lokalnie (`node apps/push-worker/src/index.mjs --once`). Migracja musi przejść na czystej bazie (B-13) i być zgodna wstecz, bo rollback kodu nie cofa migracji (`docs/architecture/operacje.md` § 2.3). Zakres powiadomień ograniczamy do zmian planu — żadnych powiadomień marketingowych ani przypomnień o zapisach.

**Rozmiar:** L
