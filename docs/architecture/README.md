# Architektura systemu — Ordynariat App

> Dokument opisuje **jak system jest zbudowany i dlaczego**. Decyzje wraz z odrzuconymi
> alternatywami są w [`docs/adr/`](../adr/README.md), a ich bieżące odwzorowanie
> w kodzie w [`adr-current-state.md`](adr-current-state.md). Model danych w
> [`model-danych.md`](model-danych.md). Ten plik nie zastępuje ADR-ów — linkuje do nich.

## 1. Po co istnieje ten system

Ordynariat Polowy organizuje pielgrzymki. Dziś organizacja opiera się na arkuszach,
telefonach i dokumentach papierowych. System ma to zastąpić trzema zdolnościami:

1. **Pielgrzym** dostaje w telefonie plan dnia, modlitwy, śpiewnik z chwytami gitarowymi,
   mapę punktów i możliwość zapisania się na pielgrzymkę — **działające bez zasięgu**.
2. **Organizator** prowadzi listę uczestników, przypisuje ich do grup, publikuje treści
   i widzi stan zapisów — z jednego panelu, bez arkuszy.
3. **System** obsługuje **wiele pielgrzymek równocześnie** w jednej instalacji,
   z rozdzieleniem danych między nimi.

## 2. Widok z lotu ptaka — Poziom 2: kontenery

<!-- zweryfikowano: 2026-12-15 · 918181f · źródło: infra/docker/docker-compose.yml -->

Źródło prawdy: `infra/docker/docker-compose.yml` (nazwy usług) oraz
[ADR-0002](../adr/0002-backend-pocketbase.md) i [ADR-0009](../adr/0009-cicd-github-actions.md).
Caddy jest jedynym wejściem z internetu; API słucha wyłącznie wewnątrz sieci.

```mermaid
flowchart TB
  internet["Internet<br/>tylko HTTPS"]
  caddy["Caddy<br/>jedyny punkt wejscia<br/>80/443 (dev: 8080/8443)"]
  web["web<br/>SPA pielgrzyma<br/>pliki statyczne"]
  admin["admin<br/>panel organizatora<br/>pliki statyczne"]
  api["api<br/>PocketBase 0.40.5<br/>port 8090 wewnatrz sieci"]
  magazyn["models<br/>lustro modeli<br/>synchronizacja plikow"]
  push["push-worker<br/>powiadomienia push"]
  kolejka["media-worker<br/>konwersja nagran do AAC m4a"]
  pb_data["pb_data<br/>wolumen SQLite"]
  internet-->caddy
  caddy-->web
  caddy-->admin
  caddy-->api
  magazyn-->caddy
  api-->pb_data
  push-->api
  kolejka-->api
```

**Siedem usług** na jednym serwerze, jeden plik `docker-compose.yml`: `caddy`,
`web`, `admin`, `api`, `models`, `push-worker` i `media-worker`. Usługa `models`
synchronizuje pliki modeli i kończy pracę. Kopie zapasowe wykonują skrypty z
`infra/scripts/` (poza Compose), a wolumenem trwałym jest `pb_data`
([ADR-0002](../adr/0002-backend-pocketbase.md), [ADR-0009](../adr/0009-cicd-github-actions.md)).

### Poziom 1: kontekst systemu

<!-- zweryfikowano: 2026-10-25 · 38552d8 · źródło: docs/architecture/rodo.md -->

Źródło prawdy: rejestr odbiorców danych w [`rodo.md`](rodo.md) oraz
[ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).
Strzałki pokazują kierunek przepływu danych, w tym danych osobowych.

```mermaid
flowchart LR
  pielgrzym["Pielgrzym<br/>telefon z PWA"]
  organizator["Organizator<br/>panel admina"]
  admin_tech["Administrator techniczny<br/>wdrozenie i backup"]
  admin_danych["Administrator danych<br/>Ordynariat"]
  system["Ordynariat App<br/>Caddy plus web plus admin plus API"]
  poczta["Dostawca poczty<br/>kody OTP"]
  kafle["Dostawca kafelkow mapy<br/>obrazki mapy"]
  magazyn["Magazyn backupow<br/>poza serwerem"]
  pielgrzym-->|"zapisy i odczyty"|system
  system-->|"plan i tresc"|pielgrzym
  organizator-->|"edycja tresci i list"|system
  system-->|"lista uczestnikow"|organizator
  admin_tech-->|"wdrozenie i backup"|system
  system-->|"logi i kopie"|magazyn
  admin_danych-->|"nadaje role"|system
  system-->|"kody OTP"|poczta
  poczta-->|"e-mail z kodem"|pielgrzym
  system-->|"pobranie kafelkow"|kafle
```

## 3. Komponenty

| Komponent | Katalog | Technologia | Odpowiedzialność |
| --- | --- | --- | --- |
| API + baza | `apps/api` | PocketBase 0.40.5 | dane, uwierzytelnianie OTP, reguły dostępu, wysyłka e-maili, migracje |
| Aplikacja pielgrzyma | `apps/web` | Vue 3.5 + Quasar 2 + PWA | wszystko, co widzi pielgrzym |
| Panel organizatora | `apps/admin` | Vue 3.5 + Quasar 2 | tabele, edycja, eksport, zarządzanie |
| Reverse proxy | `infra/caddy` | Caddy 2 | TLS, routing, nagłówki, fallback SPA |
| Typy i walidacja | `packages/shared` | TypeScript + zod | kontrakty domenowe, walidacje, mapowania — **bez zależności od Vue** |
| Klient API | `packages/api-client` | TypeScript + SDK PocketBase | jedyne miejsce, które zna transport i endpointy |
| System designu | `packages/ui` | Quasar 2 + SASS | motyw, tokeny, komponenty wspólne dla obu frontendów |

### Poziom 3: komponenty API

<!-- zweryfikowano: 2026-10-25 · 38552d8 · źródło: apps/api/migrations/ oraz apps/api/hooks/ -->

Źródło prawdy: migracje w `apps/api/migrations/` (nazwy kolekcji dokładnie jak
w [`model-danych.md`](model-danych.md) §3) oraz hooki w `apps/api/hooks/`.
Grupa „nasz kod" to pliki z repozytorium; grupa „wbudowane" to mechanizmy PocketBase.

```mermaid
flowchart TB
  subgraph nasz_kod["Nasz kod"]
    hook_rejestracji["Hook rejestracji<br/>zaklada konto user"]
    hook_walidacji["Hook walidacji<br/>zgody i pojemnosc"]
    hook_limitow["Hook limitow<br/>cooldown i limit na godzine"]
    hook_retencji["Hook retencji<br/>czysci kody i logi"]
    settings["Ustawienia<br/>SMTP i limity"]
  end
  subgraph wbudowane["Wbudowane w PocketBase"]
    otps["Tabela _otps<br/>kody i limit prob"]
    limiter["Limiter per IP<br/>40 na godzine"]
    kolejka["Kolejka e-maili<br/>email_messages"]
    cron["Cron<br/>retencja i czyszczenie"]
  end
  users["users"]
  pilgrimages["pilgrimages"]
  groups["groups"]
  participants["participants"]
  songs["songs"]
  prayers["prayers"]
  plan_days["plan_days"]
  events["events"]
  map_points["map_points"]
  user_points["user_points"]
  favorites["favorites"]
  push_subscriptions["push_subscriptions"]
  access_logs["access_logs"]
  email_messages["email_messages"]
  hook_rejestracji-->users
  hook_rejestracji-->otps
  hook_walidacji-->participants
  hook_limitow-->kolejka
  hook_retencji-->otps
  settings-->limiter
  cron-->otps
  cron-->kolejka
  kolejka-->email_messages
  smtp["SMTP<br/>dostawca poczty"]
  hook_limitow-->smtp
  participants-->pilgrimages
  groups-->pilgrimages
  songs-->pilgrimages
  prayers-->pilgrimages
  plan_days-->pilgrimages
  events-->plan_days
  map_points-->pilgrimages
  user_points-->pilgrimages
  favorites-->users
  push_subscriptions-->users
  access_logs-->pilgrimages
```

Wysyłka powiadomień push działa zgodnie z [ADR-0012](../adr/0012-powiadomienia-push.md).
Hook `apps/api/hooks/pushNotifications.pb.js` dopisuje zmiany planu do kolejki
`push_outbox`. Usługa `apps/push-worker` wysyła powiadomienia przez Web Push.

Publiczny feed ICS jest zaimplementowany w `apps/api/hooks/icalFeed.pb.js`.
Endpoint `/api/ordynariat/ical/{token}/feed.ics` udostępnia kalendarz opublikowanej
pielgrzymki. Adres jest chroniony tokenem `pilgrimages.ical_token`.

### Komponent → odpowiedzialność → pliki → ADR

| Komponent | Odpowiedzialność | Pliki | ADR |
| --- | --- | --- | --- |
| `caddy` | jedyne wejście, TLS, routing do frontendów i API | `infra/caddy/` | [0007](../adr/0007-routing-history-mode.md) |
| `web` | SPA pielgrzyma, PWA offline-first | `apps/web/` | [0005](../adr/0005-pwa-offline-first.md) |
| `admin` | panel organizatora | `apps/admin/` | [0007](../adr/0007-routing-history-mode.md) |
| `api` | dane, OTP, reguły dostępu, hooki | `apps/api/` | [0002](../adr/0002-backend-pocketbase.md) |
| `pb_data` | wolumen SQLite — jedyne trwałe dane | `infra/docker/docker-compose.yml` | [0002](../adr/0002-backend-pocketbase.md) |
| `backup` | szyfrowane kopie do magazynu zewnętrznego | `infra/scripts/` | [0009](../adr/0009-cicd-github-actions.md) |
| Kolekcje treści | plan, pieśni, modlitwy, mapa per pielgrzymka | `apps/api/migrations/` | [0002](../adr/0002-backend-pocketbase.md) |
| Hooki | rejestracja, walidacja zapisów, limity, retencja | `apps/api/hooks/` | [0003](../adr/0003-auth-email-otp.md) |
| Klient API | jedyny transport do API | `packages/api-client/` | [0001](../adr/0001-monorepo-npm-workspaces.md) |
| Typy wspólne | kontrakty domenowe bez Vue | `packages/shared/` | [0001](../adr/0001-monorepo-npm-workspaces.md) |
| UI wspólne | motyw Quasara, komponenty domenowe | `packages/ui/` | [0015](../adr/0015-quasar-zamiast-vuetify.md) |

### Dlaczego dwa osobne frontendy, a nie jeden z routingiem po roli

Patrz [ADR-0007](../adr/0007-routing-history-mode.md). W skrócie: rozmiar bundla
u pielgrzyma, powierzchnia ataku (kod panelu nie trafia do przeglądarki pielgrzyma),
niezależny rytm wdrożeń i niezależny cache PWA. Wspólny jest **cały** kod poza widokami.

## 4. Przepływ żądania (ścieżka krytyczna: start aplikacji)

To najważniejszy przepływ w projekcie — decyduje o odczuciu „działa natychmiast".

```
1. Użytkownik otwiera aplikację (może być offline)
   │
2. Service worker (Workbox) serwuje app shell z cache  ← 0 ms sieci
   │
3. Vue startuje, Pinia odtwarza stan z IndexedDB/localStorage synchronicznie
   │
4. UI renderuje się Z DANYMI Z CACHE  ← pierwszy render, brak ekranu ładowania
   │
5. Równolegle: warstwa danych wysyła żądania odświeżenia do API
   │            (limit 3 s, jeden raz, bez blokowania UI)
   │
6. Odpowiedź przychodzi → store aktualizuje się → UI reaguje reaktywnie
   │
7. Brak odpowiedzi / błąd → UI pokazuje wskaźnik "offline" i znacznik
                            "dane z HH:MM" — NIE ekran błędu
```

Realizacja: [ADR-0005](../adr/0005-pwa-offline-first.md). Wzorzec pochodzi
z działającego prototypu (`legacy/pielgrzym-vue/src/stores/library.js`), gdzie został
sprawdzony w praktyce — przenosimy go, dodając wersjonowanie cache i jawny stan błędu.

## 5. Przepływ uwierzytelniania (OTP)

Pełny kontrakt: [ADR-0003](../adr/0003-auth-email-otp.md),
[`auth-kontrakt.md`](auth-kontrakt.md). Skrót:

```
Pielgrzym                API (PocketBase)              Dostawca e-mail
    │                          │                              │
    │ POST request-otp         │                              │
    │ { email }                │                              │
    ├─────────────────────────►│                              │
    │                          │ 1. znajdź/utwórz konto       │
    │                          │ 2. wygeneruj kod (6 cyfr)    │
    │                          │ 3. ZAPISZ kod w bazie        │
    │                          │    (ważny 15 min, UTC)       │
    │ 204 (zawsze taka sama)   │ 4. wyślij e-mail asynchronicznie
    │◄─────────────────────────┼─────────────────────────────►│
    │                          │                              │
    │ POST auth-with-otp       │                              │
    │ { email, code }          │                              │
    ├─────────────────────────►│                              │
    │                          │ sprawdź: nie wygasł,         │
    │                          │ nie użyty, próby < 5         │
    │ 200 + token sesji        │                              │
    │◄─────────────────────────┤                              │
    │                          │                              │
    │ token w localStorage, sesja 30 dni                      │
    │ aplicacja działa offline dla zalogowanego użytkownika    │
```

**Niezmienniki, których złamanie jest błędem krytycznym:**

- Brak hasła w systemie i brak jakiejkolwiek ścieżki jego resetowania.
- Odpowiedź na `request-otp` jest identyczna dla istniejącego i nieistniejącego adresu.
- Ponowne żądanie kodu **nie unieważnia** kodu wysłanego wcześniej.
- Awaria SMTP nie kasuje wygenerowanego kodu.
- Wszystkie znaczniki czasu w UTC (`TZ=UTC` w kontenerach).

## 5a. Przepływy (diagramy sekwencji)

### Logowanie OTP

<!-- zweryfikowano: 2026-10-25 · 38552d8 · źródło: apps/api/hooks/onRecordRequestOTPRequest.pb.js oraz docs/architecture/auth-kontrakt.md -->

Źródło prawdy: [`auth-kontrakt.md`](auth-kontrakt.md) oraz hook
`apps/api/hooks/onRecordRequestOTPRequest.pb.js`. Uwaga: kodu OTP nie wolno
logować ani zapisywać poza tabelą `_otps` (patrz adnotacje na diagramie).

```mermaid
sequenceDiagram
  autonumber
  participant uzytkownik as Uzytkownik
  participant web as Web
  participant caddy as Caddy
  participant api as API
  participant hook as Hook
  participant otps as OTP
  participant smtp as SMTP
  uzytkownik->>web: adres e-mail
  web->>caddy: zadanie kodu
  caddy->>api: request-otp
  api->>hook: hook limitow
  hook->>api: odrzuc gdy cooldown 60 s
  hook->>api: odrzuc gdy 5 na godzine
  api->>hook: hook rejestracji
  hook->>users: znajdz lub zaloz konto
  api->>otps: zapis kodu w _otps
  api->>smtp: wysylka asynchroniczna
  api->>web: zawsze ta sama odpowiedz
  web->>uzytkownik: ekran kodu
  uzytkownik->>web: kod z e-maila
  web->>caddy: weryfikacja kodu
  caddy->>api: auth-with-otp
  api->>otps: sprawdz kod i proby
  api->>limiter: limit per IP 40 na godzine
  api->>web: token sesji 30 dni
  Note over uzytkownik,web: kodu nie loguj w UI
  Note over api,smtp: kodu nie loguj na serwerze
  Note over api,otps: kod tylko w _otps
```

### Zapis offline z synchronizacją

<!-- zweryfikowano: 2026-10-25 · 38552d8 · źródło: docs/adr/0005-pwa-offline-first.md oraz docs/adr/0017-kolejka-offline-natywny-indexeddb.md -->

Źródło prawdy: [ADR-0005](../adr/0005-pwa-offline-first.md) oraz
[ADR-0017](../adr/0017-kolejka-offline-natywny-indexeddb.md).
Ten diagram jest jednocześnie specyfikacją kolejki (powiązane: T-11).

```mermaid
sequenceDiagram
  autonumber
  participant formularz as Formularz
  participant indexeddb as Baza
  participant kolejka as Kolejka
  participant api as API
  participant hook as Hook
  participant participants as Zapisy
  participant potwierdzenie as OK
  participant konflikt as Konflikt
  formularz->>indexeddb: zapis szkicu
  indexeddb->>kolejka: wpis do kolejki
  kolejka->>kolejka: czeka na siec
  kolejka->>api: POST z kluczem idempotencji
  api->>hook: hook walidacji
  hook->>participants: zapis gdy zgody i limit OK
  participants->>api: wynik zapisu
  api->>potwierdzenie: 200 i czysc kolejke
  api->>konflikt: 409 gdy duplikat
  potwierdzenie->>formularz: ekran sukcesu
  konflikt->>formularz: ekran bledu z opisem
```

## 6. Wielodostępność (wiele pielgrzymek)

**Model:** każda kolekcja treści i zapisów ma pole `pilgrimage`. Reguły dostępu
PocketBase filtrują po przynależności użytkownika. Szczegóły: [`model-danych.md`](model-danych.md).

**Trzy poziomy kontekstu:**

| Poziom | Gdzie | Zachowanie |
| --- | --- | --- |
| Kontekst trwały | pole `users.active_pilgrimage` | ostatnio wybrana pielgrzymka — punkt startowy po zalogowaniu |
| Kontekst sesji | store Pinia (`usePilgrimageStore`) | bieżąca pielgrzymka w tej sesji; przełączenie nie wymaga przeładowania |
| Kontekst jawny | segment trasy w panelu admina (`/admin/pielgrzymki/:id/...`) | organizator pracuje na konkretnej pielgrzymce; adres jest jednoznaczny i można go wysłać koledze |

**Wymóg UX (nie tylko techniczny):** kontekst pielgrzymki jest **zawsze widoczny**
w nagłówku obu aplikacji. Ryzyko, którego pilnujemy: organizator edytuje listę
uczestników niewłaściwej pielgrzymki, bo zapomniał, którą wybrał.

## 7. Zasady projektowe (niezmienniki)

| # | Zasada | Uzasadnienie |
| --- | --- | --- |
| 1 | UI nigdy nie czeka na sieć, jeśli dane są w cache | użytkownik w terenie, słaby zasięg |
| 2 | Każde żądanie HTTP ma limit czasu i obsługę błędu | inaczej zawieszony ekran bez informacji |
| 3 | Warstwa danych zwraca jednolity typ wyniku, nie rzuca wyjątków do UI | komponent nie może mieć `try/catch` w każdej linii |
| 4 | Komponent nie zna transportu — tylko repozytorium ze `packages/api-client` | testowalność, wymienialność backendu |
| 5 | Reguły dostępu są testowane **negatywnie** | wyciek danych między pielgrzymkami to najdroższy błąd |
| 6 | Dane osobowe nie opuszczają bazy bez potrzeby; w logach są maskowane | RODO |
| 7 | Offline-first: zapis działa bez sieci i synchronizuje się później | trasa pielgrzymki |
| 8 | Zero zaokrągleń, Poppins, paleta Ordynariatu | tożsamość instytucjonalna |
| 9 | Każda zmiana architektury = ADR przed kodem | kod bez decyzji staje się decyzją domyślną |
| 10 | `legacy/` jest tylko do czytania | migracja przyrostowa, prototyp pozostaje sprawny |

## 8. Środowiska i konfiguracja

| Środowisko | Uruchomienie | Dane | Domena |
| --- | --- | --- | --- |
| `local` | `npm run docker:up` + `npm run dev` | fikcyjne (seed) | `localhost` |
| `staging` | ten sam compose, inne zmienne | kopia zanonimizowana | subdomena stagingowa |
| `production` | `docker compose pull && up -d` z tagiem | rzeczywiste | domena Ordynariatu |

Konfiguracja wyłącznie przez zmienne środowiskowe. Wzór: [`.env.example`](../../.env.example).
**Sekrety nigdy w repo** ([ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md)).

Porty lokalne: `5173` web · `5174` admin · `8090` API · `8080` Caddy.

## 9. Ograniczenia, które świadomie akceptujemy

| Ograniczenie | Dlaczego akceptujemy | Kiedy wracamy do tematu |
| --- | --- | --- |
| SQLite = jeden zapisujący naraz | skala to dziesiątki pielgrzymek i tysiące uczestników; brak ciężkich raportów | gdy potrzebne będą równoległe masowe importy lub analityka SQL |
| Token sesji w `localStorage` | prosty model Bearer, brak zależności od CSRF | gdy pojawi się realne ryzyko XSS (wtedy: cookie `HttpOnly` + CSRF) |
| Brak wersji angielskiej | nie ma odbiorcy tłumaczenia | gdy pojawi się pielgrzymka międzynarodowa |
| Brak procedury odzyskania konta | kod OTP na e-mail jest jedynym kanałem | gdy zgłoszenia „straciłem dostęp do skrzynki" staną się częste |
| Jeden serwer, brak redundancji | koszt nieuzasadniony skalą | gdy niedostępność systemu w trakcie pielgrzymki będzie krytyczna |
| Powiadomienia push tylko częściowo (iOS) | ograniczenie platformy | gdy Apple zmieni politykę |

## 10. Słownik pojęć

| Pojęcie | Znaczenie w tym projekcie |
| --- | --- |
| **Pielgrzymka** (`pilgrimage`) | jedna edycja wydarzenia, np. „Pielgrzymka Wojskowa 2026" — jednostka kontekstu |
| **Uczestnik** (`participant`) | rekord zapisu osoby na pielgrzymkę; może istnieć bez konta użytkownika |
| **Użytkownik** (`user`) | konto w systemie, identyfikowane adresem e-mail |
| **Organizator** | użytkownik z rolą `admin` |
| **OTP** | jednorazowy kod z e-maila, 6 cyfr, ważny 15 minut |
| **App shell** | minimalny zestaw plików potrzebny do uruchomienia SPA bez sieci |
| **SWR** | stale-while-revalidate — pokaż z cache, odśwież w tle |
| **Kontekst pielgrzymki** | aktualnie wybrana pielgrzymka, na której operuje użytkownik |

## 11. Dokumentacja według odbiorcy

| Odbiorca | Zacznij tutaj |
| --- | --- |
| Deweloper | [`README.md`](../../README.md), [`CONTRIBUTING.md`](../../CONTRIBUTING.md), [`agents-przewodnik.md`](../agents-przewodnik.md) |
| Utrzymujący | [`operacje.md`](operacje.md) — runbook: wdrożenie, backup, awarie |
| Organizator | [`przewodnik-organizatora.md`](../przewodnik-organizatora.md) — język nietechniczny |
| Agent AI | [`AGENTS.md`](../../AGENTS.md), [`agents-przewodnik.md`](../agents-przewodnik.md) |
| Architekt | [`docs/adr/`](../adr/README.md), [`model-danych.md`](model-danych.md), [`api.md`](api.md) |

## 12. Powiązane dokumenty

| Dokument | Zawartość |
| --- | --- |
| [`docs/adr/`](../adr/README.md) | decyzje architektoniczne wraz z odrzuconymi alternatywami |
| [`model-danych.md`](model-danych.md) | kolekcje, pola, relacje, reguły dostępu |
| [`rodo.md`](rodo.md) | **Dokument obowiązkowy** — aktualizowany w tym samym PR-ze co model danych; rejestr czynności przetwarzania i analiza ryzyka |
| [`operacje.md`](operacje.md) | wdrożenie, backup, rollback, monitoring |
| [`poczta.md`](poczta.md) | decyzja o dostawcy e-mail, SPF/DKIM/DMARC, szablon OTP — **BLOKADA PRODUKCJI** do czasu podpisania umowy (R-10) |
| [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md) | protokół testu dostarczalności na czterech skrzynkach (R-10) |
| [`incydenty.md`](incydenty.md) | procedura art. 33–34, role, rejestr incydentów i ćwiczeń (R-13) |
| [`incydenty/_szablon-zgloszenia.md`](incydenty/_szablon-zgloszenia.md) | szablon wpisu do rejestru i zgłoszenia naruszenia |
| [`incydenty/_szablon-zawiadomienia-osoby.md`](incydenty/_szablon-zawiadomienia-osoby.md) | szablon zawiadomienia osoby, której dane dotyczą |
| [`incydenty/_szablon-post-mortem.md`](incydenty/_szablon-post-mortem.md) | szablon analizy po incydencie i zadań naprawczych |
| [`sekrety.md`](sekrety.md) | inwentarz, kalendarz i rejestr rotacji sekretów (R-14) |
| [`bezpieczenstwo.md`](bezpieczenstwo.md) | nagłówki bezpieczeństwa, CSP i powierzchnie XSS (R-06, R-07) |
| [`reguly-dostepu.md`](reguly-dostepu.md) | reguły dostępu PocketBase i macierz scenariuszy penetracyjnych (R-11) |
| [`przeglad-regul.md`](przeglad-regul.md) | checklista przeglądu reguł dostępu przed wydaniem (R-11) |
| [`podatnosci.md`](podatnosci.md) | progi naprawy, rejestr wyjątków i proces skanowania podatności (R-12) |
| [`wydajnosc.md`](wydajnosc.md) | budżety startu, chunki, cache Workboxa i pomiar pierwszego renderu |
| [`testy.md`](testy.md) | piramida testów, dane testowe, komendy i ograniczenia |
| [`api.md`](api.md) | endpointy, payloady, kody błędów, przykłady `curl` |
| [`przewodnik-organizatora.md`](../przewodnik-organizatora.md) | przewodnik dla organizatora bez żargonu |
| [`CHANGELOG.md`](../../CHANGELOG.md) | historia wydań i release notes |
| [`docs/backlog/`](../backlog/README.md) | zadania do wykonania |
| [`AGENTS.md`](../../AGENTS.md) | zasady pracy agentów i ludzi |