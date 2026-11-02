# Ordynariat App — Cyfrowy Przewodnik Pielgrzyma

Monorepo aplikacji pielgrzymkowej Ordynariatu Polowego: **SPA/PWA dla pielgrzyma**,
**panel administracyjny** w stylu Airtable/NocoDB oraz **backend** obsługujący
wiele pielgrzymek równocześnie.

> **Status: przebudowa struktury (etap 1).** Kod aplikacji pielgrzyma istnieje i działa
> (katalog `legacy/pielgrzym-vue`). Docelowa struktura `apps/*` + `packages/*` +
> `infra/*` jest dopiero tworzona — patrz sekcja [Stan projektu](#stan-projektu).

---

## 1. Co to jest

Aplikacja wspiera organizację i przebieg pielgrzymek:

| Obszar                | Dla kogo    | Opis                                                                      |
| --------------------- | ----------- | ------------------------------------------------------------------------- |
| Przewodnik pielgrzyma | pielgrzym   | plan dnia, modlitwy, śpiewnik z diagramami chwytów, mapa punktów, kontakt |
| Zapisy na pielgrzymkę | pielgrzym   | wybór pielgrzymki, zapis, dane uczestnika, status zapisu                  |
| Panel administracyjny | organizator | widok tabelaryczny, edycja danych, lista uczestników danej pielgrzymki    |
| Wiele pielgrzymek     | oba         | jeden system, wiele równoległych pielgrzymek, przełącznik kontekstu       |

Kluczowe wymagania niefunkcjonalne: **offline-first PWA**, **minimalne opóźnienie
renderu UI** (dane z cache natychmiast, sieć tylko odświeża w tle), **logowanie
bez haseł** (kod jednorazowy na e-mail), **całość na Dockerze**.

---

## 2. Stack

| Warstwa       | Technologia                                                           | Decyzja                                              |
| ------------- | --------------------------------------------------------------------- | ---------------------------------------------------- |
| Backend       | PocketBase 0.40.5 (Go + SQLite) na Dockerze                           | [ADR-0002](docs/adr/0002-backend-pocketbase.md)      |
| Baza danych   | SQLite w wolumenie PocketBase                                         | [ADR-0002](docs/adr/0002-backend-pocketbase.md)      |
| Frontend      | Vue 3 + Vite 7 + TypeScript + Pinia                                   | [ADR-0001](docs/adr/0001-monorepo-npm-workspaces.md) |
| Biblioteka UI | Quasar 2 (motyw własny, zero dodatkowego CSS)                         | [ADR-0015](docs/adr/0015-quasar-zamiast-vuetify.md)  |
| Routing       | Vue Router 4 (history mode)                                           | [ADR-0007](docs/adr/0007-routing-history-mode.md)    |
| Logowanie     | OTP na e-mail (bez haseł, bez resetu hasła)                           | [ADR-0003](docs/adr/0003-auth-email-otp.md)          |
| PWA           | vite-plugin-pwa + Workbox                                             | [ADR-0005](docs/adr/0005-pwa-offline-first.md)       |
| Testy         | Vitest (unit), Playwright (E2E), PocketBase w kontenerze (integracja) | [ADR-0006](docs/adr/0006-strategia-testow.md)        |
| CI/CD         | GitHub Actions + Docker Compose                                       | [ADR-0009](docs/adr/0009-cicd-github-actions.md)     |
| Reverse proxy | Caddy (automatyczny HTTPS)                                            | [ADR-0009](docs/adr/0009-cicd-github-actions.md)     |

Wszystkie decyzje architektoniczne wraz z uzasadnieniem i odrzuconymi
alternatywami: [`docs/adr/`](docs/adr/README.md).

---

## 3. Struktura repozytorium

```
ordynariat-app/
├── apps/
│   ├── api/          # PocketBase: migracje kolekcji, hooki, seed, Dockerfile
│   ├── web/          # SPA/PWA pielgrzyma (Vue 3 + Quasar)
│   └── admin/        # panel administracyjny (Vue 3 + Quasar, data-grid)
├── packages/
│   ├── shared/       # typy domenowe, walidacja (zod), stałe — wspólne dla appek
│   ├── api-client/   # klient PocketBase + typowane repozytoria
│   └── ui/           # wspólne komponenty i motyw (tokeny z design.md)
├── infra/
│   ├── docker/       # docker-compose.yml, Dockerfile'e, healthchecki
│   ├── caddy/        # konfiguracja reverse proxy + HTTPS
│   └── scripts/      # backup, restore, smoke-test
├── docs/
│   ├── adr/          # Architecture Decision Records (obowiązkowe dla każdej zmiany architektury)
│   ├── backlog/      # zadania/ = 20 pakietów roboczych (źródło GitHub Issues)
│   │                 # epiki/   = 121 szczegółowych specyfikacji (rozwinięcie pakietów)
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

- Node.js >= 22, npm >= 10, Docker Desktop >= 4.30 (z `docker compose`), Git.

Co robi: jedna komenda pokazuje wszystkie wersje naraz.

```bash
node -v; npm -v; docker compose version
```

Oczekiwany wynik: `v22.x.x`, `10.x.x` (lub nowsze) oraz wiersz
`Docker Compose version v2.x.x`. Jeśli któraś wersja jest za stara —
zaktualizuj ją przed dalszymi krokami (Node przez `nvm`/instalator,
Docker Desktop przez instalator).

### 4.2 Krok 1 — klonowanie

Co robi: pobiera repozytorium i wchodzi do jego katalogu.

```bash
git clone https://github.com/pasjonatprogramowania/ordynariat-app.git "ordynariat-app"
cd "ordynariat-app"
```

Oczekiwany wynik: katalog `ordynariat-app` z plikami repo.
Ścieżki zawsze bierz w cudzysłów — katalog może zawierać spacje.

### 4.3 Krok 2 — instalacja zależności

Co robi: instaluje workspace'y npm (`apps/*`, `packages/*`).

```bash
npm install
```

Oczekiwany wynik: na końcu podsumowanie `added N packages`
bez błędów krytycznych.

### 4.4 Krok 3 — plik `.env`

Co robi: tworzy lokalną konfigurację z szablonu.

```bash
cp .env.example .env
```

Oczekiwany wynik: plik `.env` obok `.env.example`.
Uzupełnij w nim:

- `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` — konto superadministratora
  do pierwszego uruchomienia (potem zmień hasło i usuń tę linię).
- `SMTP_*` (albo `MAIL_API_KEY` + `MAIL_FROM`) — wysyłka kodów OTP.
  **Bez skonfigurowanego SMTP nie da się zalogować** (kod nigdy nie dotrze);
  z pustymi polami stack wstanie, ale logowanie nie zadziała.

Plik `.env` jest ignorowany przez git — nigdy go nie commituj.

### 4.5 Krok 4 — kontenery

Co robi: buduje i startuje PocketBase + web + admin + Caddy.

```bash
npm run docker:up
```

Oczekiwany wynik: cztery kontenery w stanie `running (healthy)`.
Sprawdź: `docker compose -f infra/docker/docker-compose.yml ps`.

### 4.6 Krok 5 — migracje i seed

Co robi: zakłada kolekcje w bazie, potem wstawia dane startowe.

```bash
npm run pb:migrate
npm run pb:seed
npm run pb:seed:pilgrimages
```

Oczekiwany wynik: lista wykonanych migracji bez błędów,
potem liczba utworzonych rekordów (pielgrzymki, pieśni, modlitwy).
Drugi seed dodaje pielgrzymki Lourdes 2026, Rzym 2025 i Jasna Góra 2026
(dni planu, wydarzenia, grupy, punkty mapy); oba są idempotentne.

### 4.7 Krok 6 — otwarcie aplikacji

- Pielgrzym (web): <http://localhost:8080> — strona startowa przewodnika.
- Panel organizatora: <http://localhost:8080/admin/> — ekran logowania panelem.
- API health: <http://localhost:8090/api/health> — odpowiedź 200
  z JSON-em zawierającym pole `"code": 200`.

### 4.8 Praca nad jedną aplikacją (bez Dockera)

Co robią: startują pojedynczą aplikację albo bramkę jakości.

```bash
npm run dev              # apps/web  -> http://localhost:5173
npm run dev:admin        # apps/admin -> http://localhost:5174
npm run test             # testy jednostkowe wszystkich workspace'ów
npm run lint             # ESLint
npm run typecheck        # kontrola typów
```

Oczekiwany wynik: dev serwuje stronę na podanym porcie,
test/lint/typecheck kończą się bez błędów.
Testy jednostkowe nie wymagają Dockera;
testy integracyjne (`npm run test:integration`) wymagają.

### 4.9 Rozwiązywanie problemów

Portów nie zmieniamy w konfiguracji (AGENTS.md § 11).

| Objaw                                         | Przyczyna / co zrobić                                                                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port zajęty (`5173`, `5174`, `8080`, `8090`)  | Sprawdź, kto słucha: `docker compose -f infra/docker/docker-compose.yml ps` oraz `netstat -ano \| findstr :5173`; zatrzymaj obcy proces albo stary kontener |
| Biała strona po starcie                       | Brak `VITE_PB_URL` w zbudowanym obrazie (zmienne `VITE_*` są wstrzykiwane w czasie budowy) — przebuduj obraz                                                |
| Kod OTP odrzucany mimo poprawnego przepisania | Brak `TZ=UTC` w kontenerach — sprawdź `.env` i zrestartuj stack                                                                                             |
| Brak e-maila z kodem                          | SMTP nieskonfigurowane albo wiadomość w spamie; sprawdź `SMTP_*`/`MAIL_API_KEY` i tabelę `email_messages` w panelu PocketBase                               |
| 404 po odświeżeniu głębokiego adresu          | Brak fallbacku SPA w Caddy — sprawdź `infra/caddy/Caddyfile`                                                                                                |
| Puste `/admin/`                               | Zły `base` w buildzie panelu — `VITE_BASE_PATH` musi kończyć się ukośnikiem (`/admin/`), potem przebudowa                                                   |
| Wolumen `pb_data` pusty po restarcie          | Dane trzyma nazwany wolumen — nigdy nie używaj `down -v` (kasuje bazę)                                                                                      |
| Stara wersja w przeglądarce                   | Zarejestrowany service worker serwuje cache: wyrejestruj go (DevTools → Application → Service Workers → Unregister), wyczyść dane witryny i odśwież         |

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
   przez git), a dla `npm run docker:up` w głównym `.env`:

   ```bash
   VITE_DEMO_ACCOUNTS=true
   ```

2. API musi działać z `APP_ENV=development` (endpoint demo rejestruje się
   wyłącznie poza produkcją). W Dockerze wartość jest przekazywana jako build
   arg `VITE_DEMO_ACCOUNTS`.
3. Na ekranie logowania wpisz jeden z adresów:

   - `demo@user.pl` — zwykły użytkownik (aplikacja pielgrzyma),
   - `demo@admin.pl` — organizator (rola `admin`); po zalogowaniu w aplikacji pielgrzyma następuje automatyczne przejście do panelu `/admin/`.

4. Kod dla obu kont to `12345` (pięć cyfr, zamiast sześciocyfrowego OTP).
   Żądanie kodu nie wysyła wiadomości.

> **UWAGA:** to mechanizm wyłącznie deweloperski. **Przed buildem produkcyjnym
> usuń `VITE_DEMO_ACCOUNTS` (m.in. z `apps/web/.env.development.local`) oraz plik
> `apps/api/hooks/demoLogin.pb.js`.** Build wypisze w konsoli głośne
> ostrzeżenie, a endpoint `/api/ordynariat/demo-login` jest niedostępny poza
> `APP_ENV=development/local/test`.

---

## 5. Stan projektu

Epiki E1–E8 są zrealizowane (historia: `git log master`):
backend z migracjami i OTP, frontend pielgrzyma, panel organizatora,
PWA offline-first, testy, CI/CD i runbook operacyjny.
W toku: E9 — dokumentacja i onboarding (ten pakiet).

Pełny, wykonalny backlog: [`docs/backlog/`](docs/backlog/README.md).

Backlog ma **trzy warstwy**: 9 epików (fazy projektu) → **20 pakietów roboczych** →
GitHub Issues. Pakiet jest jednostką pracy i zamknięcia; epik to szczegółowa
specyfikacja każdego zadania w środku pakietu.

Co robią: walidacja struktury backlogu i podgląd synchronizacji issues.

```bash
npm run backlog:validate    # sprawdza strukturę i pokrycie (blokuje przy błędzie)
npm run issues:plan         # pokazuje, co zostałoby utworzone — nic nie wysyła
```

Oczekiwany wynik: `backlog:validate` kończy się bez błędów.
Wysyłka (`npm run issues:sync`) wymaga zgody człowieka — AGENTS.md § 3.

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
- **Zakaz pushowania do zdalnego repozytorium bez wyraźnej zgody człowieka** — patrz AGENTS.md § 5.
- Commity w formacie [Conventional Commits](https://www.conventionalcommits.org/).
- Zasady dla ludzi: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 8. Licencja

Kod prywatny (repozytorium `private`). Treści religijne (pieśni, modlitwy) mogą być
objęte odrębnymi prawami — patrz `docs/architecture/dane-i-prawa.md`.
