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

| Warstwa       | Technologia                                                                  | Decyzja                                              |
| ------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| Backend       | PocketBase (Go + SQLite) na Dockerze                                         | [ADR-0002](docs/adr/0002-backend-pocketbase.md)      |
| Baza danych   | SQLite w wolumenie PocketBase                                                | [ADR-0002](docs/adr/0002-backend-pocketbase.md)      |
| Frontend      | Vue 3 + Vite + TypeScript + Pinia                                            | [ADR-0001](docs/adr/0001-monorepo-npm-workspaces.md) |
| Biblioteka UI | Vuetify 4                                                                    | [ADR-0004](docs/adr/0004-ui-framework-vuetify.md)    |
| Routing       | Vue Router 4 (history mode)                                                  | [ADR-0007](docs/adr/0007-routing-history-mode.md)    |
| Logowanie     | OTP na e-mail (bez haseł, bez resetu hasła)                                  | [ADR-0003](docs/adr/0003-auth-email-otp.md)          |
| PWA           | vite-plugin-pwa + Workbox                                                    | [ADR-0005](docs/adr/0005-pwa-offline-first.md)       |
| Testy         | Vitest (unit/component), Playwright (E2E), Playwright + compose (integracja) | [ADR-0006](docs/adr/0006-strategia-testow.md)        |
| CI/CD         | GitHub Actions + Docker Compose                                              | [ADR-0009](docs/adr/0009-cicd-github-actions.md)     |
| Reverse proxy | Caddy (automatyczny HTTPS)                                                   | [ADR-0009](docs/adr/0009-cicd-github-actions.md)     |

Wszystkie decyzje architektoniczne wraz z uzasadnieniem i odrzuconymi
alternatywami: [`docs/adr/`](docs/adr/README.md).

---

## 3. Struktura repozytorium

```
ordynariat-app/
├── apps/
│   ├── api/          # PocketBase: migracje kolekcji, hooki, seed, Dockerfile
│   ├── web/          # SPA/PWA pielgrzyma (Vue 3 + Vuetify)
│   └── admin/        # panel administracyjny (Vue 3 + Vuetify, data-grid)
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

## 4. Szybki start

### 4.1 Wymagania

- Node.js >= 22 (`nvm use`)
- npm >= 10
- Docker Desktop >= 4.30 (z `docker compose`)
- Git

### 4.2 Pierwsze uruchomienie (docelowo — po zakończeniu etapu 1)

```bash
cp .env.example .env          # uzupełnij SMTP i hasło admina
npm install                   # instalacja workspace'ów
npm run docker:up             # PocketBase + web + admin + Caddy
npm run pb:migrate            # migracje kolekcji
npm run pb:seed               # dane startowe (pielgrzymki, pieśni, modlitwy)
```

Aplikacja: <http://localhost:8080> · API: <http://localhost:8090> ·
panel PocketBase: <http://localhost:8090/_/>

### 4.3 Praca nad pojedynczą aplikacją

```bash
npm run dev              # apps/web  -> http://localhost:5173
npm run dev:admin        # apps/admin -> http://localhost:5174
npm run test             # testy jednostkowe wszystkich workspace'ów
npm run lint             # ESLint
npm run typecheck        # vue-tsc
```

### 4.4 Uruchomienie prototypu (działa dziś)

```bash
cd legacy/pielgrzym-vue
npm install
npm run dev
```

---

## 5. Stan projektu

| Etap | Zakres                                                        | Status          |
| ---- | ------------------------------------------------------------- | --------------- |
| 0    | Analiza istniejącego kodu, designu i wybór stacku             | ✅ zakończony   |
| 1    | Struktura monorepo, ADR-y, zasady repo, backlog (20 pakietów) | ✅ zakończony   |
| 2    | Backend: model danych, migracje, OTP, API                     | ⬜ do zrobienia |
| 3    | Frontend: migracja na Vuetify, warstwa danych, logowanie      | ⬜ do zrobienia |
| 4    | Panel administratora                                          | ⬜ do zrobienia |
| 5    | PWA offline-first + wydajność                                 | ⬜ do zrobienia |
| 6    | DevOps: CI/CD, środowiska, backupy, monitoring                | ⬜ do zrobienia |

Pełny, wykonalny backlog: [`docs/backlog/`](docs/backlog/README.md).

Backlog ma **trzy warstwy**: 9 epików (fazy projektu) → **20 pakietów roboczych** →
GitHub Issues. Pakiet jest jednostką pracy i zamknięcia; epik to szczegółowa
specyfikacja każdego zadania w środku pakietu.

```bash
npm run backlog:validate    # sprawdza strukturę i pokrycie (blokuje przy błędzie)
npm run issues:plan         # pokazuje, co zostałoby utworzone — nic nie wysyła
ALLOW_GH_WRITE=1 npm run issues:sync    # tworzy issues (wymaga zgody człowieka — AGENTS.md § 3)
ALLOW_GH_WRITE=1 npm run issues:relink  # wpina numery issues w zależności
```

---

## 6. Zasady współpracy

- **Każdy agent AI musi przeczytać [AGENTS.md](AGENTS.md) przed pierwszą zmianą.**
- Zmiana architektury wymaga nowego ADR-a ([szablon](docs/adr/0000-szablon.md)).
- **Zakaz pushowania do zdalnego repozytorium bez wyraźnej zgody człowieka** — patrz AGENTS.md § 5.
- Commity w formacie [Conventional Commits](https://www.conventionalcommits.org/).
- Zasady dla ludzi: [CONTRIBUTING.md](CONTRIBUTING.md).

---

## 7. Licencja

Kod prywatny (repozytorium `private`). Treści religijne (pieśni, modlitwy) mogą być
objęte odrębnymi prawami — patrz `docs/architecture/dane-i-prawa.md`.
