# Ordynariat App — Cyfrowy Przewodnik Pielgrzyma

Monorepo aplikacji pielgrzymkowej Ordynariatu Polowego: **PWA dla pielgrzyma**,
**panel organizatora**, **aplikacja nadawcy** tłumaczenia mszy i wspólny **backend**,
który obsługuje wiele pielgrzymek równocześnie.

> **Status: aplikacja działa i jest rozwijana.** Zakres i to, co jeszcze trwa:
> sekcja [Stan projektu](#5-stan-projektu).

---

## 1. Co to jest

Aplikacja wspiera organizację i przebieg pielgrzymek:

| Obszar                | Dla kogo                   | Opis                                                                                              |
| --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------- |
| Przewodnik pielgrzyma | pielgrzym                  | plan dnia, modlitwy, śpiewnik z chwytami, mapa punktów, ogłoszenia, dokumenty, nagrania, kontakt  |
| Zapisy na pielgrzymkę | pielgrzym                  | wybór pielgrzymki, zapis, dane uczestnika, status zapisu                                          |
| Czat                  | pielgrzym, sztab           | pokoje i grupy szyfrowane end-to-end, ankiety, sprawdzanie obecności kodem QR, powiadomienia push |
| Msza na żywo          | pielgrzym, nadawca         | słuchanie tłumaczenia mszy w aplikacji; dźwięk wysyła osobna aplikacja na komputer                |
| Panel organizatora    | organizator, opiekun grupy | uczestnicy, grupy, plan, treści, czat, import i eksport CSV                                       |
| Wiele pielgrzymek     | wszyscy                    | jeden system, wiele równoległych pielgrzymek, przełącznik kontekstu                               |

Kluczowe wymagania niefunkcjonalne: **offline-first PWA**, **minimalne opóźnienie
renderu UI** (dane z cache natychmiast, sieć tylko odświeża w tle), **logowanie
bez haseł** (kod jednorazowy na e-mail), **całość na Dockerze**.

---

## 2. Stack

| Warstwa       | Technologia                                                      | Decyzja                                                  |
| ------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| Backend       | PocketBase 0.40.5 (Go + SQLite) na Dockerze                      | [ADR-0002](docs/adr/0002-backend-pocketbase.md)          |
| Baza danych   | SQLite w wolumenie PocketBase                                    | [ADR-0002](docs/adr/0002-backend-pocketbase.md)          |
| Frontend      | Vue 3 + Vite 8 + TypeScript + Pinia                              | [ADR-0001](docs/adr/0001-monorepo-npm-workspaces.md)     |
| Biblioteka UI | Quasar 2 (motyw własny, zero dodatkowego CSS)                    | [ADR-0015](docs/adr/0015-quasar-zamiast-vuetify.md)      |
| Routing       | Vue Router 5 (history mode)                                      | [ADR-0007](docs/adr/0007-routing-history-mode.md)        |
| Logowanie     | OTP na e-mail (bez haseł, bez resetu hasła)                      | [ADR-0003](docs/adr/0003-auth-email-otp.md)              |
| PWA           | vite-plugin-pwa + Workbox                                        | [ADR-0005](docs/adr/0005-pwa-offline-first.md)           |
| Testy         | Vitest (unit), Playwright (E2E), lokalny PocketBase (integracja) | [ADR-0006](docs/adr/0006-strategia-testow.md)            |
| CI/CD         | GitHub Actions + Docker Compose                                  | [ADR-0009](docs/adr/0009-cicd-github-actions.md)         |
| Reverse proxy | Caddy (automatyczny HTTPS)                                       | [ADR-0009](docs/adr/0009-cicd-github-actions.md)         |
| Powiadomienia | Web Push (`apps/push-worker`)                                    | [ADR-0012](docs/adr/0012-powiadomienia-push.md)          |
| Msza na żywo  | aplikacja nadawcy (Rust, Tauri 2) i serwer dźwięku Icecast       | [ADR-0105](docs/adr/0105-transmisja-tlumaczenia-mszy.md) |

Wszystkie decyzje architektoniczne wraz z uzasadnieniem i odrzuconymi
alternatywami: [`docs/adr/`](docs/adr/README.md).

---

## 3. Struktura repozytorium

```
ordynariat-app/
├── apps/
│   ├── api/          # PocketBase: migracje kolekcji, hooki, seed, Dockerfile
│   ├── web/          # SPA/PWA pielgrzyma (Vue 3 + Quasar)
│   ├── admin/        # panel administracyjny (Vue 3 + Quasar, data-grid)
│   ├── media-worker/ # konwersja nagrań do AAC m4a
│   ├── push-worker/  # wysyłka powiadomień Web Push
│   ├── broadcaster/  # rdzeń nadawania tłumaczenia mszy (Rust)
│   └── broadcaster-desktop/ # aplikacja nadawcy na komputer (Tauri 2)
├── packages/
│   ├── shared/       # typy domenowe, walidacja (zod), stałe — wspólne dla appek
│   ├── api-client/   # klient PocketBase + typowane repozytoria
│   └── ui/           # wspólne komponenty i motyw (tokeny z design.md)
├── infra/
│   ├── docker/       # docker-compose.yml, Dockerfile'e, healthchecki
│   ├── caddy/        # konfiguracja reverse proxy + HTTPS
│   ├── icecast/      # serwer dźwięku mszy na żywo
│   ├── models/       # lustro modeli dla aplikacji nadawcy
│   └── scripts/      # backup, restore, smoke-test
├── docs/
│   ├── adr/          # Architecture Decision Records (obowiązkowe dla każdej zmiany architektury)
│   ├── backlog/      # zadania/ = pakiety robocze (źródło GitHub Issues)
│   │                 # epiki/   = szczegółowe specyfikacje (rozwinięcie pakietów)
│   ├── architecture/ # opis systemu, model danych, kontrakty API
│   ├── recon/        # analizy wejściowe (audyt kodu, design, ewaluacje)
│   └── superpowers/  # specyfikacje i plany wykonawcze
├── legacy/
│   └── pielgrzym-vue/ # działający prototyp sprzed przebudowy (źródło migracji)
├── scripts/          # skrypty repo (generowanie issues, walidacje)
├── .github/          # workflowy CI, szablony issues/PR
├── AGENTS.md         # zasady pracy agentów AI w tym repo
└── CONTRIBUTING.md   # zasady pracy ludzi
```

---

## 4. Szybki start (≈5 minut na typowym laptopie)

### 4.1 Wymagania

- Docker Desktop >= 4.30 (z `docker compose`) i Git.
- Node.js >= 22 i npm >= 10 są potrzebne **tylko do pracy nad kodem**
  (dev-servery, testy, lint). Do uruchomienia całego stacku wystarczy Docker.

Co robi: pokazuje wersje Dockera, Compose i Gita.

```bash
docker compose version
git --version
```

Oczekiwany wynik: `Docker Compose version v2.x.x` oraz `git version 2.x.x`.
Jeśli wersja jest za stara — zaktualizuj Docker Desktop przed dalszymi krokami.

### 4.2 Krok 1 — klonowanie

Co robi: pobiera repozytorium i wchodzi do jego katalogu.

```bash
git clone https://github.com/pasjonatprogramowania/ordynariat-app.git "ordynariat-app"
cd "ordynariat-app"
```

Oczekiwany wynik: katalog `ordynariat-app` z plikami repo.
Ścieżki zawsze bierz w cudzysłów — katalog może zawierać spacje.

### 4.3 Krok 2 — zależności

Do uruchomienia stacku przez Docker **nie uruchamiaj `npm install`**.
Każdy obraz instaluje zależności sam podczas budowy (`npm ci` w Dockerfile).

`npm install` jest potrzebny wyłącznie do pracy bez Dockera — opis w § 4.8.

### 4.4 Krok 3 — plik `.env`

Co robi: tworzy lokalną konfigurację z szablonu.

```bash
cp .env.example .env          # bash
Copy-Item .env.example .env   # PowerShell
```

Oczekiwany wynik: plik `.env` obok `.env.example`.
Uzupełnij w nim:

- `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` - konto superadministratora.
  Zostają w `.env`: compose wymaga ich przy każdym starcie. Hasło zmieniaj
  w `.env` (i w menedżerze haseł), nie w panelu `/_/`.
- `PB_MEDIA_WORKER_EMAIL`, `PB_MEDIA_WORKER_PASSWORD` - konto techniczne
  konwersji nagrań; bez niego `media-worker` działa, ale nic nie robi, a nagrania
  zostają w statusie `pending`.
- `SMTP_*` i `MAIL_FROM` — wysyłka kodów OTP.
  **Bez skonfigurowanego SMTP nie da się zalogować** (kod nigdy nie dotrze);
  z pustymi polami stack wstanie, ale logowanie nie zadziała.
- `ICECAST_SOURCE_PASSWORD`, `ICECAST_RELAY_PASSWORD`, `ICECAST_ADMIN_PASSWORD` -
  trzy różne losowe hasła serwera dźwięku mszy (`openssl rand -hex 32`). Bez nich
  kontener `icecast` restartuje się w kółko; reszta aplikacji działa.
- `LIVE_MASS_SECRET` - potrzebny tylko do transmisji mszy; pusty ją wyłącza.

Dla lokalnego developmentu ustaw także:

- `APP_ENV` — zostaw puste albo wpisz `development`; lokalna nakładka
  (`docker-compose.override.yml`) i tak ustawia `development`. Bez tej nakładki
  compose użyje `production` i wyłączy endpointy testowe i demo.
- `SEED_ON_START=true` — przy starcie API wstawi dane demonstracyjne.
- `VITE_DEMO_ACCOUNTS=true` — build aplikacji pielgrzyma pokaże konta demo.
- `OTP_TEST_ENDPOINT_ENABLED=true` i `DEMO_LOGIN_ENABLED=true` — włączają
  testowy odczyt OTP i endpoint `POST /api/ordynariat/demo-login`.
  Bez tych flag logowanie demo zwraca 404.

Plik `.env` jest ignorowany przez git — nigdy go nie commituj.

### 4.5 Krok 4 — kontenery

Co robi: buduje obrazy i startuje PocketBase, web, admin, Caddy, Icecast, models, push-worker i media-worker.

```bash
docker compose --env-file .env \
  -f infra/docker/docker-compose.yml \
  -f infra/docker/docker-compose.override.yml \
  up -d --build
```

Oczekiwany wynik: siedem usług w stanie `running` (pięć ze statusem
`healthy`, push-worker i media-worker bez healthchecku). Usługa `models`
kończy pracę po synchronizacji plików. Sprawdź:

```bash
docker compose --env-file .env \
  -f infra/docker/docker-compose.yml \
  -f infra/docker/docker-compose.override.yml \
  ps
```

Zatrzymanie i podgląd logów:

```bash
docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml down
docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml logs -f
```

Nigdy nie używaj `down -v` — kasuje wolumen z bazą danych.

### 4.6 Krok 5 — migracje i seed

Migracje i import treści wykonują się automatycznie przy każdym starcie API
(`docker-entrypoint.sh`). Nie uruchamiaj ich ręcznie.

Dane demonstracyjne, w tym pielgrzymki Lourdes 2026, Rzym 2025 i Jasna Góra 2026,
wstawia `SEED_ON_START=true` (sekcja 4.4). Bez tej zmiennej same pielgrzymki dodasz ręcznie:

```bash
docker compose --env-file .env \
  -f infra/docker/docker-compose.yml \
  -f infra/docker/docker-compose.override.yml \
  exec -T api node /app/apps/api/seed/seed-pilgrimages.mjs
```

Oba seedy są idempotentne — ponowne uruchomienie nie duplikuje rekordów.

### 4.7 Krok 6 — otwarcie aplikacji

- Pielgrzym (web): <http://localhost:8080> — strona startowa przewodnika.
- Panel organizatora: <http://localhost:8080/admin/> — ekran logowania panelem.
- API health: <http://localhost:8090/api/health> — odpowiedź 200
  z JSON-em zawierającym pole `"code": 200`.

### 4.8 Praca nad kodem bez Dockera (opcjonalnie)

Ta ścieżka wymaga jednorazowo `npm install`; nie jest potrzebna do samego
uruchomienia stacku. Używaj jej do dev-serverów i bramek jakości.

```bash
npm install
npm run dev              # apps/web  -> http://localhost:5173
npm run dev:admin        # apps/admin -> http://localhost:5174
npm run test             # testy jednostkowe wszystkich workspace'ów
npm run lint             # ESLint
npm run typecheck        # kontrola typów
```

Oczekiwany wynik: dev serwuje stronę na podanym porcie,
test/lint/typecheck kończą się bez błędów.
Testy jednostkowe nie wymagają Dockera. Testy integracyjne
(`npm run test:integration`) uruchamiają PocketBase z pliku: zmienna `PB_BIN`
albo `pocketbase` (Windows: `pocketbase.exe`) w katalogu głównym repo.
Testy w przeglądarce (`npm run test:e2e`) wymagają działającego stacku.

### 4.9 Rozwiązywanie problemów

Portów nie zmieniamy w konfiguracji (AGENTS.md § 11).

| Objaw                                            | Przyczyna / co zrobić                                                                                                                                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port zajęty (`5173`, `5174`, `8080`, `8090`)     | Sprawdź, kto słucha: `docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml ps` oraz `netstat -ano \| findstr :8080`; zatrzymaj obcy proces albo stary kontener                               |
| 404 na `/api/ordynariat/demo-login`              | Brak flag w `.env`: ustaw `APP_ENV=development`, `OTP_TEST_ENDPOINT_ENABLED=true`, `DEMO_LOGIN_ENABLED=true` i odtwórz API: `docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml up -d api` |
| Błąd ładowania `/assets/src-*.js` po przebudowie | Stary service worker serwuje poprzedni `index.html`; wyrejestruj go (DevTools → Application → Service Workers → Unregister), wyczyść dane witryny i odśwież                                                                                           |
| Biała strona po starcie                          | Brak `VITE_PB_URL` w zbudowanym obrazie (zmienne `VITE_*` są wstrzykiwane w czasie budowy) — przebuduj obraz                                                                                                                                          |
| Kod OTP odrzucany mimo poprawnego przepisania    | Brak `TZ=UTC` w kontenerach — sprawdź `.env` i zrestartuj stack                                                                                                                                                                                       |
| Brak e-maila z kodem                             | SMTP nieskonfigurowane albo wiadomość w spamie; sprawdź `SMTP_*` i tabelę `email_messages` w panelu PocketBase                                                                                                                                        |
| 404 po odświeżeniu głębokiego adresu             | Brak fallbacku SPA w Caddy — sprawdź `infra/caddy/Caddyfile`                                                                                                                                                                                          |
| Puste `/admin/`                                  | Zły `base` w buildzie panelu — `VITE_BASE_PATH` musi kończyć się ukośnikiem (`/admin/`), potem przebudowa                                                                                                                                             |
| Wolumen `pb_data` pusty po restarcie             | Dane trzyma nazwany wolumen — nigdy nie używaj `down -v` (kasuje bazę)                                                                                                                                                                                |
| Stara wersja w przeglądarce                      | Zarejestrowany service worker serwuje cache: wyrejestruj go (DevTools → Application → Service Workers → Unregister), wyczyść dane witryny i odśwież                                                                                                   |

### 4.10 Konta do logowania (tylko development)

> Dane wyłącznie lokalne. Przed jakimkolwiek wdrożeniem zmień hasło
> superadministratora i nie kopiuj tych wartości do środowiska produkcyjnego.

**PocketBase (panel bazy):** <http://localhost:8090/_/>

- e-mail: `admin@example.com`
- hasło: `zmien-mnie-na-dlugie-haslo`

Wartości pochodzą z lokalnego `.env` (`PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`).
Panel `/_/` jest celowo zablokowany przez Caddy (404), dlatego otwieramy go
bezpośrednio na porcie `8090`.

**Panel organizatora:** <http://localhost:8080/admin/> (dev: <http://localhost:5174/admin/>)

Logowanie odbywa się kodem OTP na e-mail — nie ma haseł. Konto z uprawnieniami
organizatora wymaga ustawienia pola `role = "admin"` w kolekcji `users`
(panel PocketBase → kolekcja `users` → wybrany rekord → `role`).

**Konto pielgrzyma (demo):** dowolny fikcyjny adres, np. `pielgrzym@example.com`.

1. Wpisz adres na ekranie logowania aplikacji pielgrzyma.
2. Bez SMTP kod nie wychodzi e-mailem — w development odczytasz go z mailboxa
   testowego:

   ```bash
   curl "http://localhost:8090/api/ordynariat/test/last-otp?email=pielgrzym@example.com"
   ```

   Odpowiedź: `{"code":"123456","otpId":"..."}`. Endpoint działa wyłącznie
   poza produkcją. Konto tworzy się automatycznie przy pierwszym poprawnym kodzie.

**Konta demo (development):** szybkie logowanie bez wysyłki e-maila.

1. Dla `npm run dev` ustaw w `apps/web/.env.development.local` (plik ignorowany
   przez git), a dla Docker Compose w głównym `.env`:

   ```bash
   VITE_DEMO_ACCOUNTS=true
   APP_ENV=development
   OTP_TEST_ENDPOINT_ENABLED=true
   DEMO_LOGIN_ENABLED=true
   ```

2. `VITE_DEMO_ACCOUNTS` jest argumentem **builda** — po zmianie przebuduj obraz
   web. `APP_ENV` i pozostałe flagi są odczytywane przy starcie API — wystarczy
   odtworzyć kontener API:

   ```bash
   docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml up -d --build web
   docker compose --env-file .env -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml up -d api
   ```

3. Na ekranie logowania wpisz jeden z adresów:

   - `demo@user.pl` - zwykły użytkownik (aplikacja pielgrzyma),
   - `demo@admin.pl` - organizator (rola `admin`); po zalogowaniu w aplikacji pielgrzyma następuje automatyczne przejście do panelu `/admin/`,
   - `demo@opiekun.pl` - opiekun grupy (rola `opiekun`); przy logowaniu dostaje pierwszą grupę pierwszej opublikowanej pielgrzymki, więc widzi jej uczestników i czat.

4. Kod dla wszystkich kont to `12345` (pięć cyfr, zamiast sześciocyfrowego OTP).
   Żądanie kodu nie wysyła wiadomości.

> **UWAGA:** to mechanizm wyłącznie deweloperski. Przy `APP_ENV=production`
> endpoint `/api/ordynariat/demo-login` zwraca 404, a konta demo tracą uprawnienia
> przy starcie API ([ADR-0088](docs/adr/0088-blokada-kont-demo-na-produkcji.md)).
> Przed buildem produkcyjnym usuń też `VITE_DEMO_ACCOUNTS`, m.in. z
> `apps/web/.env.development.local`, żeby aplikacja nie pokazywała kont demo.

---

## 5. Stan projektu

Gotowe są: backend z logowaniem kodem, aplikacja pielgrzyma działająca bez zasięgu,
panel organizatora, szyfrowany czat, nagrania, powiadomienia i transmisja tłumaczenia
mszy. Bieżące zadania i ich status: [GitHub Issues](https://github.com/pasjonatprogramowania/ordynariat-app/issues).

Aplikacja nadawcy (Windows, Linux, macOS) jest wydawana jako wersja próbna w
[GitHub Releases](https://github.com/pasjonatprogramowania/ordynariat-app/releases);
opis: [`apps/broadcaster-desktop/README.md`](apps/broadcaster-desktop/README.md).

Specyfikacje zadań są w [`docs/backlog/`](docs/backlog/README.md): epik opisuje
szczegóły, pakiet roboczy jest jednostką pracy, a jego status śledzi GitHub Issue.

Co robią: walidacja struktury backlogu i podgląd synchronizacji issues.

```bash
npm run backlog:validate    # sprawdza strukturę i pokrycie (blokuje przy błędzie)
npm run issues:plan         # pokazuje, co zostałoby utworzone — nic nie wysyła
```

Oczekiwany wynik: `backlog:validate` kończy się bez błędów.
Wysyłka (`npm run issues:sync`) zmienia zgłoszenia na GitHubie — zasady: AGENTS.md § 3.

### Sprawdzanie obecności kodem QR

Sztab (organizator albo opiekun grupy) tworzy w czacie sprawdzenie obecności:
menu „+” → **Sprawdzenie obecności** → osoby, tytuł, termin.

- W wiadomości sprawdzenia jest przycisk **„Kod QR do wydruku”**: **jeden kod dla wszystkich osób** w tym sprawdzeniu. Przycisk **Drukuj** otwiera widok do wydruku — kod można powiesić przy wejściu.
- Pielgrzym skanuje kod w aplikacji (w PWA kamerą na żywo, w APK zdjęciem kodu zrobionym wbudowanym aparatem) — jego status zmienia się na **„Obecny”**.
- Kod zawiera tajny token sprawdzenia. API porównuje zeskanowaną wartość z tokenem i odrzuca potwierdzenie bez zgodnego kodu (`400 invalid_qr`), więc samo kliknięcie „Odznacz obecność” nie wystarcza. Token widzi tylko sztab.

---

## 6. Co dalej

- Nowy deweloper: [CONTRIBUTING.md](CONTRIBUTING.md) (pierwsze dwa tygodnie, procedury).
- Agent AI: [AGENTS.md](AGENTS.md) i [przewodnik dla agentów](docs/agents-przewodnik.md).
- Osoba utrzymująca: [runbook operacyjny](docs/architecture/operacje.md)
  i [przegląd architektury](docs/architecture/README.md).
- Organizator pielgrzymki: [przewodnik organizatora](docs/przewodnik-organizatora.md).
- API: [dokumentacja API](docs/architecture/api.md) · wydania: [CHANGELOG.md](CHANGELOG.md).

---

## 7. Zasady współpracy

- **Każdy agent AI musi przeczytać [AGENTS.md](AGENTS.md) przed pierwszą zmianą.**
- Zmiana architektury wymaga nowego ADR-a ([szablon](docs/adr/0000-szablon.md)).
- `master` zmienia się tylko przez Pull Request. Co agent może wypchnąć bez pytania,
  a co wymaga zgody człowieka: AGENTS.md § 3.
- Commity w formacie [Conventional Commits](https://www.conventionalcommits.org/).
- Zasady dla ludzi: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 8. Licencja

Repozytorium jest publiczne, ale nie ma pliku licencji: kod można czytać, a użycie go
poza tym projektem wymaga zgody właściciela. Treści religijne (pieśni, modlitwy) mogą być
objęte odrębnymi prawami; ich źródło i licencję zapisuje panel
([ADR-0086](docs/adr/0086-proweniencja-formularzy-panelu-i-pola-licencji.md)).

---

## 9. Import CSV

Osiem zakładek panelu (uczestnicy, plan, pieśni, modlitwy, ogłoszenia, dokumenty,
punkty mapy, grupy) ma przycisk **Importuj** (ikona `mdi-upload` na dolnym
pasku). Import działa w trzech krokach: wybór pliku → podgląd ze sprawdzeniem
każdego wiersza → **Importuj**. Zapisują się tylko poprawne wiersze, a na końcu
widać, ile zaimportowano i ile pominięto.

### 9.1 Zasady wspólne

- Separator: **średnik** (`;`), kodowanie **UTF-8** (BOM dozwolony).
- Pierwszy wiersz to nagłówek i jest pomijany. Kolumny są czytane **po kolejności**,
  więc nie przestawiaj ich ani nie usuwaj; niepotrzebną zostaw pustą.
- Dry-run przed zapisem: błędny wiersz pokazuje komunikat i **nie trafia do bazy**.
- Duplikaty (ten sam slug pieśni/modlitwy) są **pomijane z raportem** — import
  nigdy nie nadpisuje istniejących rekordów.
- Wiersze utworzone przez import: uczestnicy ze statusem `pending`, treści jako
  **szkice** (`isPublished: false`).
- Plik CSV pozostaje **wyłącznie w pamięci przeglądarki** (RODO — dane osobowe
  uczestników nie są nigdzie wysyłane poza API przy zapisie); limit rozmiaru
  pliku: **5 MB**.

### 9.2 Kolumny per zakładka

Najprościej zacząć od przycisku **Pobierz wzór** w oknie importu: plik ma właściwą
kolejność kolumn i przykładowy wiersz. **Pogrubione** kolumny są wymagane; wiersz bez
nich nie zostanie zapisany.

| Zakładka    | Plik wzoru             | Kolumny w kolejności                                                                                                                |
| ----------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Uczestnicy  | `uczestnicy-wzor.csv`  | **Imię**, **Nazwisko**, **E-mail**, **Telefon**, **Jednostka wojskowa**, **Stopień**, **Stanowisko**, Grupa                         |
| Plan        | `plan-wzor.csv`        | **Dzień**, **Data**, **Tytuł dnia**, Grupy dnia, **Godzina od**, Godzina do, **Wydarzenie**, Miejsce, Adres, Opis, Grupy wydarzenia |
| Pieśni      | `piesni-wzor.csv`      | Adres (slug), **Tytuł**, Kategoria, Autor, **Wiersze**                                                                              |
| Modlitwy    | `modlitwy-wzor.csv`    | Adres (slug), **Tytuł**, Kategoria, **Treść modlitwy**                                                                              |
| Ogłoszenia  | `ogloszenia-wzor.csv`  | **Tytuł**, **Treść ogłoszenia**, Zajawka, Grupy                                                                                     |
| Dokumenty   | `dokumenty-wzor.csv`   | **Nazwa**, Opis, Adres pliku (PDF lub link)                                                                                         |
| Punkty mapy | `punkty-mapy-wzor.csv` | **Nazwa punktu**, Typ, **Szerokość (lat)**, **Długość (lng)**, Opis                                                                 |
| Grupy       | `grupy-wzor.csv`       | **Nazwa grupy**, Opiekun, Telefon opiekuna, Limit miejsc                                                                            |

- Pusty adres (slug) pieśni lub modlitwy powstaje z tytułu.
- Telefon uczestnika ma 9 cyfr, z `+48` albo bez. Data ma format `RRRR-MM-DD`, a godzina `GG:MM`.
- Grupy wpisuj nazwami, które już istnieją w panelu; kilka nazw rozdziel przecinkiem.
  U uczestnika podaj jedną grupę.
- Szerokość i długość geograficzna przyjmują kropkę albo przecinek.

### 9.3 Eksport CSV

Każda z tych zakładek ma obok przycisk **Eksportuj** (ikona `mdi-download`). Pobiera
dane bieżącej pielgrzymki do pliku z separatorem `;` i BOM (otwiera się w polskim Excelu).

- Plan, pieśni, modlitwy, ogłoszenia, dokumenty, punkty mapy i grupy: te same kolumny
  co we wzorze importu. Eksport punktów mapy nie obejmuje tras.
- Uczestnicy: w oknie eksportu wybierasz kolumny, więc taki plik nie musi pasować do importu.

Eksport **nie jest kopią zapasową**. Przy ponownym imporcie takiego pliku:

- plan: wydarzenia dodają się drugi raz, a dni bez wydarzeń są odrzucane,
- pieśni: import nie przenosi akordów,
- wartości zaczynające się od `+` lub `-` (telefon, ujemne współrzędne) mają
  w pliku apostrof na początku i trzeba go usunąć.

Kopie zapasowe bazy opisuje [runbook operacyjny](docs/architecture/operacje.md).
