# CONTRIBUTING.md — jak pracować w repozytorium Ordynariat App

> Ten dokument jest dla **ludzi**. Zasady dla agentów AI są w `AGENTS.md` — i mają
> pierwszeństwo, jeśli dokumenty się różnią. Wersja: 1.1 · Ostatnia aktualizacja: 2026-10-25.

**Legenda oznaczeń użytych w tym dokumencie:**

| Oznaczenie                | Znaczenie                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `[PLANOWANE — <zadanie>]` | Polecenie/plik jeszcze **nie istnieje** w repo. Zadziała po wykonaniu wskazanego zadania (identyfikatory zadań pochodzą z ADR-ów). |
| ✅                        | Działa w repo **dziś** (po `npm install`).                                                                                         |
| ⛔                        | Operacja nieodwracalna albo zakazana przez `AGENTS.md`.                                                                            |

---

## 1. Witaj

**Ordynariat App** to system wspierający organizację pielgrzymek Ordynariatu Polowego
Wojska Polskiego. Trzy części: aplikacja pielgrzyma (`apps/web`), panel organizatora
(`apps/admin`) i backend z bazą (`apps/api` — PocketBase).

| Kto                                            | Rola                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| właściciel produktu: **pasjonatprogramowania** | decyzje produktowe i architektoniczne (zatwierdza ADR-y)                  |
| Ty (junior developer)                          | implementacja zadań z backlogu, we własnych gałęziach, przez Pull Request |
| agenci AI                                      | wykonują zadania w tym samym repozytorium, według `AGENTS.md`             |

**Gdzie szukać pomocy — w tej kolejności:**

1. `AGENTS.md` — zasady pracy, zakazy, checklista zakończenia zadania.
2. `docs/adr/README.md` + `docs/adr/0001..0010` — **zawsze** przed pierwszą zmianą
   w danym obszarze. Decyzje są już podjęte; nie wymyślasz własnych.
3. `docs/architecture/` — jak system jest zbudowany, model danych, RODO, operacje.
4. `docs/backlog/README.md` — backlog i kryteria akceptacji.
5. GitHub Issues — zadania; pytanie zadaj w komentarzu do issue, nie w prywatnej wiadomości.
6. `docs/recon/` — analizy wejściowe (audyt prototypu, specyfikacja designu, ewaluacje).
7. Pracujesz z agentem AI? Przeczytaj `docs/agents-przewodnik.md`, zanim zlecisz mu zadanie.
8. Jesteś organizatorem pielgrzymki (bez żargonu)? `docs/przewodnik-organizatora.md` `[PLANOWANE — N-07]`.

**Zasady, które musisz znać zanim cokolwiek napiszesz:**

- Nie pushujesz niczego na GitHub bez **osobnej, wyraźnej zgody człowieka w tej samej
  rozmowie** (`AGENTS.md` § 3). Zgoda na commit to nie zgoda na push.
- Nie commitujesz bezpośrednio na `master`. Zawsze gałąź + Pull Request.
- Każda zmiana zachowania ma **najpierw failujący** test.
- Nie zgadujesz nazw kolekcji, pól ani endpointów — czytasz migracje i `packages/api-client`.
- Logowanie to **kod OTP na e-mail**. Nie ma haseł, nie ma resetu hasła — nie „poprawiaj" tego.

---

## 2. Wymagania środowiska

| Narzędzie      | Wersja                                                                               | Weryfikacja                                   |
| -------------- | ------------------------------------------------------------------------------------ | --------------------------------------------- |
| Node.js        | 22 LTS (plik `.nvmrc` zawiera `22`)                                                  | `node -v` → `v22.x.x`                         |
| npm            | >= 10 (wymuszone w `package.json` → `engines`)                                       | `npm -v` → `10.x` lub nowsze                  |
| Git            | dowolna aktualna                                                                     | `git --version`                               |
| Docker Desktop | z `docker compose` v2 (komenda bez myślnika: `docker compose`, nie `docker-compose`) | `docker --version` i `docker compose version` |
| Edytor         | VS Code + rozszerzenia: Vue - Official, ESLint, Prettier, EditorConfig               | —                                             |

Ustawienie wersji Node przez `nvm`:

```powershell
nvm install 22
nvm use 22          # w katalogu repo wystarczy: nvm use
node -v
```

```bash
nvm install 22
nvm use 22          # lub: nvm use    (czyta .nvmrc)
node -v
```

Kodowanie i końce linii: **UTF-8 bez BOM, LF** — wymuszone przez `.editorconfig`
i `.gitattributes`. Nie zmieniaj tych ustawień w edytorze dla plików repo.

⛔ Ścieżki w tym repo zawierają spacje — **każdą ścieżkę podawaj w cudzysłowach**:

```powershell
Set-Location "legacy/pielgrzym-vue"
npm run dev
```

```bash
cd "legacy/pielgrzym-vue"
npm run dev
```

---

## 3. Pierwsze uruchomienie krok po kroku

### 3.1 Stan na dziś — wszystkie polecenia działają

Przebudowa struktury jest zakończona: każde polecenie z tego rozdziału działa
wprost po `npm install`. Jeśli któreś nie działa na Twoim komputerze, przyczyna
leży w środowisku (wersja Node, Docker, zajęte porty) — patrz rozdział 9.

| Polecenie / plik                                                 | Status dziś | Uwagi                                                                            |
| ---------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| `legacy/pielgrzym-vue` (prototyp: `npm install` + `npm run dev`) | ✅ działa   | —                                                                                |
| `npm install` w katalogu głównym                                 | ✅ działa   | `"prepare": "husky \|\| exit 0"` — poprawka na Windows jest już w `package.json` |
| `npm run dev` / `dev:admin` / `typecheck` / `build`              | ✅ działa   | workspace'y `apps/*`, `packages/*`                                               |
| `npm run docker:up` / `docker:down` / `docker:logs`              | ✅ działa   | `infra/docker/docker-compose.yml`                                                |
| `npm run pb:migrate`                                             | ✅ działa   | migracje w `apps/api/migrations/`                                                |
| `npm run pb:seed`                                                | ✅ działa   | `apps/api/seed/seed.mjs`                                                         |
| `npm run lint`                                                   | ✅ działa   | `eslint.config.js` (ESLint 9)                                                    |
| `npm run test` (Vitest)                                          | ✅ działa   | `vitest.docs.config.ts` + testy w workspace'ach                                  |
| `npx playwright test`                                            | ✅ działa   | wymaga podniesionego stacka z `docker compose`                                   |
| Git hooks (husky + lint-staged)                                  | ✅ aktywne  | katalog `.husky/`                                                                |

Wniosek praktyczny: pracujesz pełnym przepływem z rozdziału 4 (gałąź → test
failujący → bramka → PR). Prototyp służy wyłącznie jako materiał referencyjny
przy przenoszeniu ekranów (`docs/migracja/README.md`).

### 3.2 Klonowanie i instalacja

```powershell
git clone https://github.com/pasjonatprogramowania/ordynariat-app.git "ordynariat-app"
Set-Location "ordynariat-app"
Copy-Item ".env.example" ".env"
npm install            # gdy błąd "'true' is not recognized..." -> npm install --ignore-scripts (rozdział 9)
```

```bash
git clone https://github.com/pasjonatprogramowania/ordynariat-app.git "ordynariat-app"
cd "ordynariat-app"
cp .env.example .env
npm install            # gdy błąd "'true' is not recognized..." -> npm install --ignore-scripts (rozdział 9)
```

Po `npm install`: **jeden** `node_modules` i **jeden** `package-lock.json` w katalogu
głównym (npm workspaces — `ADR-0001`). Nie robisz `npm install` w `apps/*` ani
`packages/*`.

### 3.3 Plik `.env` — co uzupełnić

`.env` jest ignorowany przez git. Uzupełnij **przed** pierwszym `docker compose up`:

| Zmienna                               | Co wpisać                                                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `PB_VERSION`                          | **nie zmieniaj** — wersja PocketBase jest przypięta (dziś `0.40.5`); zmiana wersji wymaga ADR-a                               |
| `PB_ENCRYPTION_KEY`                   | losowy klucz, np. `openssl rand -hex 16`; **jego utrata = utrata konfiguracji SMTP**                                          |
| `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` | konto superadministratora; zostają w `.env`, bo compose wymaga ich przy każdym starcie. Hasło zmieniaj w `.env`, nie w panelu |
| `SMTP_*`, `MAIL_API_KEY`, `MAIL_FROM` | dane dostawcy wysyłki kodów OTP (własny SMTP albo dostawca API: Resend/Postmark/Mailgun)                                      |
| `TZ`                                  | **musi zostać `UTC`** — od tego zależy 15-minutowe wygasanie kodów OTP (`ADR-0003` § 2)                                       |
| `VITE_PB_URL`                         | adres API widziany przez przeglądarkę — lokalnie `http://localhost:8090`                                                      |

Nigdy nie wklejasz do repo prawdziwych danych dostępowych. Wartości w `.env.example`
są celowo fikcyjne (`example.com`).

### 3.4 Uruchomienie backendu i danych startowych

```bash
npm run docker:up      # PocketBase + web + admin + Caddy
npm run pb:migrate     # migracje kolekcji (schema z repo, nie z panelu)
npm run pb:seed        # dane startowe: pielgrzymki, pieśni, modlitwy, plan
```

```powershell
npm run docker:up
npm run pb:migrate
npm run pb:seed
```

Te same polecenia działają w PowerShell i bash — nie zawierają składni powłoki.

### 3.5 Adresy lokalne

| Adres                      | Co tam jest                                                                  |
| -------------------------- | ---------------------------------------------------------------------------- |
| <http://localhost:5173>    | aplikacja pielgrzyma — dev server Vite (`npm run dev`)                       |
| <http://localhost:5174>    | panel organizatora — dev server Vite (`npm run dev:admin`)                   |
| <http://localhost:8090>    | API PocketBase                                                               |
| <http://localhost:8090/_/> | panel diagnostyczny PocketBase — **nie** panel organizatora (`ADR-0002` § 6) |
| <http://localhost:8080>    | Caddy — całość przez reverse proxy, tak jak na produkcji (z fallbackiem SPA) |

### 3.6 Uruchomienie prototypu (`legacy/pielgrzym-vue`)

⛔ **`legacy/pielgrzym-vue` NIE jest workspace'em** (`ADR-0001`, konsekwencje neutralne):
ma własny `package.json`, `package-lock.json` i `node_modules`. `npm install` w katalogu
głównym **nie** zainstaluje jego zależności, a `npm run dev` w korzeniu **nie** uruchomi
prototypu.

```powershell
Set-Location "legacy/pielgrzym-vue"
npm install
npm run dev            # Vite 5, hash routing, https://localhost:5173
```

```bash
cd "legacy/pielgrzym-vue"
npm install
npm run dev
```

Prototyp jest **tylko do czytania** (`AGENTS.md` § 6): nie rozwijasz go, nie poprawiasz
w nim błędów i nie przenosisz plików przez `git mv`. Plan przenoszenia ekranów:
`docs/migracja/README.md`.

---

## 4. Codzienna praca

### 4.1 Polecenia z katalogu głównego

| Polecenie              | Co robi                                                          | Uwagi                                         |
| ---------------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| `npm run dev`          | dev server `apps/web` → <http://localhost:5173>                  |                                               |
| `npm run dev:admin`    | dev server `apps/admin` → <http://localhost:5174>                |                                               |
| `npm run test`         | Vitest we wszystkich workspace'ach (`--workspaces --if-present`) |                                               |
| `npm run lint`         | ESLint (`eslint .`)                                              | zaległości: opis pod tabelą                   |
| `npm run format`       | Prettier, zapisuje zmiany                                        | naprawia formatowanie automatycznie           |
| `npm run format:check` | Prettier bez zapisu — to sprawdza CI                             | uruchom przed PR-em                           |
| `npm run typecheck`    | `vue-tsc --noEmit` w każdym workspace                            |                                               |
| `npm run build`        | build wszystkich workspace'ów                                    |                                               |
| `npm run docker:up`    | `docker compose up -d --build`                                   |                                               |
| `npm run docker:down`  | zatrzymanie kontenerów (dane zostają)                            |                                               |
| `npm run docker:logs`  | logi wszystkich usług na żywo                                    | `Ctrl+C` kończy podglądanie, nie kontenery    |
| `npm run pb:migrate`   | migracje PocketBase w kontenerze `api`                           | `ADR-0002` § 3: schema tylko plikami migracji |

Reguły `ordynariat/*` (rzutowanie `as`, porzucony timer, plik ponad 400 linii kodu) blokują tylko **nowe**
naruszenia. Stare są policzone w `eslint-suppressions.json`; gdy liczba w pliku urośnie, lint pokazuje
wszystkie jego naruszenia danej reguły, także stare. Wyjątek: plik, który już przekracza 400 linii, może rosnąć
dalej, bo limit linii zgłasza jedno naruszenie na plik. Do limitu nie liczą się puste linie i komentarze skryptu.

- Naprawione stare naruszenie: lokalny lint kończy się kodem 2, dopóki nie zmniejszysz licznika przez
  `npm run lint -- --prune-suppressions`. CI tego nie wymaga, żeby scalenie dwóch napraw nie psuło `master`.
- Przeniesiony plik z zaległościami: przenieś też jego wpis w `eslint-suppressions.json` pod nową ścieżkę.
- Nowego naruszenia nie dopisuj do `eslint-suppressions.json` — napraw je według komunikatu.

### 4.2 Uruchomienie jednego testu (Vitest)

```bash
# jeden plik, z katalogu głównego
npx vitest run "apps/web/src/features/songbook/__tests__/chords.spec.ts"

# jeden plik w konkretnym workspace
npm run test --workspace @ordynariat/web -- "src/features/songbook/__tests__/chords.spec.ts"

# jeden test po nazwie
npx vitest run -t "nie renderuje diagramu dla nieznanego akordu"

# tryb watch (bez "run")
npx vitest "apps/web/src/features/songbook/__tests__/chords.spec.ts"
```

Zasady testów: `data-testid` zamiast selektorów CSS, zakaz `sleep`/`waitForTimeout`,
zakaz asercji, które nie mogą sfailować (`AGENTS.md` § 9, `ADR-0006`).

### 4.3 Testy E2E (Playwright)

E2E uruchamiamy **przeciwko prawdziwemu stackowi** z `docker compose` (`ADR-0006`,
poziom 4):

```bash
npm run docker:up
npx playwright install --with-deps     # tylko pierwszy raz
npx playwright test                    # wszystkie projekty (Chromium + WebKit mobile)
npx playwright test "tests/e2e/otp-login.spec.ts"   # jeden plik
npx playwright test --ui               # tryb interaktywny
npx playwright test --project=webkit   # jeden projekt
```

Skrót `npm run test:e2e` robi to samo co `npx playwright test` (`ADR-0006`).

### 4.4 Kolejność pracy nad zadaniem

1. Przeczytaj issue i powiązane ADR-y. Nie zaczynasz bez kryteriów akceptacji.
2. `git switch master && git pull` → `git switch -c feat/krotki-opis`.
3. Test, który failuje → implementacja → test zielony (`AGENTS.md` § 9).
4. Bramka lokalna: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`.
5. `git status` i `git diff --staged` — sprawdź, co dokładnie commitujesz.
6. Commit w formacie Conventional Commits (rozdział 5).
7. Push gałęzi i Pull Request — **po uzyskaniu zgody człowieka** (`AGENTS.md` § 3).

---

## 5. Git flow

### 5.1 Gałęzie

Wzorzec: `<typ>/<krótki-opis-kebab-case>`, odchodzi od aktualnego `master`.

| Prefiks     | Do czego                               | Przykład                               |
| ----------- | -------------------------------------- | -------------------------------------- |
| `feat/`     | nowa funkcjonalność                    | `feat/otp-email-login`                 |
| `fix/`      | poprawka błędu                         | `fix/pwa-manifest-base-path`           |
| `docs/`     | dokumentacja, ADR                      | `docs/adr-0011-quasar-reconsideration` |
| `chore/`    | konfiguracja, narzędzia, CI            | `chore/ci-cache-npm`                   |
| `refactor/` | zmiana struktury bez zmiany zachowania | `refactor/split-api-client`            |

Jedna gałąź = **jedno zadanie z backlogu**. Nie łączysz dwóch niezwiązanych zadań.
`master` jest chroniony: wchodzisz na niego wyłącznie Pull Requestem.

### 5.2 Commity — Conventional Commits

```
<typ>(<zakres>): <opis w trybie rozkazującym, po angielsku>

[opcjonalne ciało: co i dlaczego, po polsku]
[opcjonalne stopki: Closes #123, Refs #456, BREAKING CHANGE: ...]
```

**Typy** (skopiowane bez zmian z `AGENTS.md` § 4.2 — nie zmieniaj znaczenia):

| Typ        | Kiedy                                  |
| ---------- | -------------------------------------- |
| `feat`     | nowa funkcjonalność                    |
| `fix`      | poprawka błędu                         |
| `docs`     | dokumentacja                           |
| `style`    | formatowanie, brak zmiany zachowania   |
| `refactor` | zmiana struktury bez zmiany zachowania |
| `perf`     | wydajność                              |
| `test`     | dodanie/poprawa testów                 |
| `build`    | system budowania, zależności           |
| `ci`       | konfiguracja CI                        |
| `chore`    | pozostałe prace porządkowe             |
| `revert`   | wycofanie wcześniejszego commita       |

**Zakresy** w tym repo (również bez zmian z `AGENTS.md` § 4.2):
`api`, `web`, `admin`, `ui`, `shared`, `api-client`,
`infra`, `ci`, `docs`, `adr`, `deps`.

**Dobry commit:**

```
feat(api): add pilgrimage participant access rules

Reguła: uczestnik widzi wyłącznie własny rekord, organizator
widzi wszystkie rekordy pielgrzymki, do której jest przypisany.

Closes #42
```

**Zły commit (i dlaczego):**

```
poprawki                    # brak typu i zakresu, zero informacji co i dlaczego
WIP                         # commit nie przechodzi bramki jakości
fix stuff + formatowanie    # dwie niezwiązane zmiany w jednym commicie
```

### 5.3 Kiedy amend, kiedy rebase

| Sytuacja                                                   | Co robisz                                                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit **lokalny, niewypchnięty**, poprawiasz treść/opis   | `git commit --amend`                                                                                                                                             |
| Commit **już wypchnięty** na gałąź, na której pracują inni | Nowy commit opisujący poprawkę, np. `fix(web): prevent OTP resend before cooldown` (`AGENTS.md` § 4.3)                                                           |
| Twoja gałąź jest za `master`                               | `git fetch origin` → `git rebase origin/master`                                                                                                                  |
| Ktoś inny wypchnął na **Twoją** gałąź                      | `git fetch origin` → `git rebase origin/<twoja-gałąź>`; ⛔ nigdy `--force` na gałęzi współdzielonej bez zgody i ostrzeżenia o konsekwencjach (`AGENTS.md` § 3.5) |
| Chcesz mieć punkt powrotu przed rebase                     | `git branch backup/<nazwa-gałęzi>`                                                                                                                               |
| `master`                                                   | ⛔ nigdy nie rebasujesz i nie pushujesz `master` lokalnie — tylko PR                                                                                             |

Przed każdym commitem: `git status` + `git diff --staged`. Zakaz `git add .`
bez tego sprawdzenia — to najczęstsza droga do wycieku sekretu (`AGENTS.md` § 4.3).

---

## 6. Pull Request

### 6.1 Zasada „mały PR"

- Jeden PR = **jedno zadanie z backlogu** = jedna logiczna zmiana.
- Cel: **do ~400 zmienionych linii i do ~15 plików**. Powyżej tego recenzent traci
  kontekst, a ryzyko regresji rośnie.
- Nie mieszasz w jednym PR rzeczy „przy okazji" (`AGENTS.md` § 2.1). Zauważyłeś inny
  problem — zakładasz issue i robisz osobny PR.
- Duże zadanie dzielisz na etapy **działające po każdym kroku** (np. model danych →
  repozytorium → widok). Każdy etap = osobny PR.
- Migracja ekranów z prototypu: **jeden ekran = jeden PR** (`docs/migracja/README.md`).

### 6.2 Szablon opisu PR (skopiuj i wypełnij)

```markdown
## Co

Krótko: co dokładnie zmienia ten PR (2-4 zdania, rzeczowniki, nie ogólniki).

## Dlaczego

Problem, który rozwiązuje; numer issue. Jeśli dotyczy architektury — numer ADR-a.

## Jak przetestować

1. <krok 1>
2. <krok 2>

Polecenia:

    npm run docker:up
    npm run test
    npx playwright test "tests/e2e/<plik>.spec.ts"

Wynik lokalny: <wklej fragment wyjścia, nie parafrazę>

## Zrzuty ekranu (wymagane dla zmian UI)

| przed     | po        |
| --------- | --------- |
| <obrazek> | <obrazek> |

Zrzuty dla mobile (360 px) i desktop (1280 px).

## Zależności (jeśli dodano)

1. Dlaczego bez nowej zależności się nie da (własny kod < 50 linii? stdlib? API przeglądarki?)
2. Koszt: rozmiar bundla, licencja, aktywność projektu
3. Kto to utrzyma, gdy autor porzuci projekt

## Checklista (AGENTS.md § 12)

- [ ] Przeczytałem AGENTS.md i odpowiednie ADR-y
- [ ] Zmieniłem tylko pliki w zakresie zadania (git diff --stat)
- [ ] Sprawdziłem, czy nie naruszam niezmienników designu (§ 8.3)
- [ ] Brak sekretów i danych osobowych w zmianach
- [ ] Testy: nowe testy dodane, wszystkie przechodzą (wklej wynik)
- [ ] lint / typecheck / build przechodzą (wklej wynik)
- [ ] Zaktualizowałem dokumentację, jeśli zmiana jej dotyczy
- [ ] Dodałem ADR, jeśli zmiana dotyczy architektury
- [ ] Zaktualizowałem issue/kryteria akceptacji
- [ ] Podałem dowód wykonania (polecenia + wyniki), nie zapewnienie
- [ ] NIE wykonałem żadnej operacji na GitHubie bez zgody (§ 3)
- [ ] Wskazałem, czego nie udało się zrobić lub co wymaga decyzji człowieka

Closes #<numer issue>
```

Ten sam układ jest w `.github/PULL_REQUEST_TEMPLATE.md`;
GitHub podstawi go automatycznie przy tworzeniu PR-a.

### 6.3 Gdy CI jest czerwone

1. Otwórz log **konkretnego** joba (`lint`, `typecheck`, `test`,
   `test:integration`, `build`, `e2e`, `lighthouse`, `docker` —
   `ADR-0009` § 1).
2. Odtwórz to samo polecenie lokalnie (polecenia z rozdziału 4). Nie zgadujesz przyczyny.
3. Napraw **przyczynę**, nie objaw: nie dodajesz `skip`, nie wyłączasz reguły lintera,
   nie luzujesz asercji, nie podnosisz timeoutu bez uzasadnienia.
4. Jeśli job jest niestabilny (przechodzi po ponownym uruchomieniu bez zmiany kodu) —
   zgłoś issue z linkiem do uruchomienia i wynikiem. Nie ukrywaj tego w opisie PR-a.
5. Jeśli któryś krok nie przechodzi **z powodu niezwiązanego z Twoim zadaniem** —
   napisz to wprost w opisie PR-a (`AGENTS.md` § 9, bramka).
6. Poprawki po review: `git commit --amend` (jeśli commit nie jest wypchnięty) albo
   osobny commit z opisem, co poprawiono.

### 6.4 Jak odpowiadać na review

- Odpowiadasz na **każdy** komentarz: albo zmiana w kodzie, albo uzasadnienie, dlaczego
  nie zmieniasz. „Resolve" bez odpowiedzi jest błędem.
- Nie przepisujesz cudzego kodu „przy okazji" w swoim PR — zgłaszasz to jako osobne issue.
- Nie zgadzasz się? Podaj argument techniczny i wskaż ADR/audyt. Decyzja właściciela
  produktu jest wiążąca.
- Zamiast pisać „zrobione" — wklej wynik polecenia, które to potwierdza.
- Nie pushujesz poprawek po review bez zgody człowieka na push (`AGENTS.md` § 3);
  lokalne commity możesz robić swobodnie (`AGENTS.md` § 3.4).

---

## 7. Czego NIE robić

| ⛔ Zakaz                                                                   | Dlaczego / co zamiast tego                                                                                                                                                        |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pushować na `master`**                                                   | `master` jest chroniony; każda zmiana przez PR. Push na `master` = cofnięcie commita i raport (`AGENTS.md` § 0).                                                                  |
| **Pushować czegokolwiek na GitHub bez zgody człowieka**                    | Zgoda musi być wyraźna, aktualna i konkretna — na tę jedną operację (`AGENTS.md` § 3).                                                                                            |
| **Commitować `.env`** (i innych plików z sekretami)                        | W repo jest tylko `.env.example` z wartościami fikcyjnymi. Sekret w historii gita jest sekretem spalonym.                                                                         |
| **Commitować `pb_data/`**                                                  | Zawiera bazę SQLite, backupy i **klucz podpisu tokenów** (`ADR-0002` § 2). Jest w `.gitignore` — nie usuwaj tego wpisu.                                                           |
| **Commitować `node_modules/`, `dist/`, `coverage/`, `playwright-report/`** | Artefakty generowane. Nie należą do repo (`AGENTS.md` § 4.3).                                                                                                                     |
| **Zmieniać migracji, które już poszły na produkcję**                       | Migracja to fakt historyczny. Zmiana schema = **nowy** plik migracji; najpierw dodaj pole, potem je wypełnij, dopiero w kolejnym wydaniu usuwaj stare (`ADR-0009` § 8).           |
| **Zmieniać schema klikaniem w panelu PocketBase**                          | Panel `/_/` służy do diagnostyki. Schema istnieje wyłącznie w `apps/api/migrations/*.js` (`ADR-0002` § 3).                                                                        |
| **Dodawać zależności bez uzasadnienia**                                    | Najpierw odpowiedz na trzy pytania z `AGENTS.md` § 7 (bez nowej zależności? koszt? kto utrzyma?). Zakazane: nieutrzymywane, niejasna licencja, pobierające kod z sieci w runtime. |
| **Wpisywać danych osobowych** (seed, testy, zrzuty ekranu, dokumentacja)   | RODO. Wyłącznie dane fikcyjne: `jan@example.com`, nazwiska oczywiście przykładowe (`ADR-0010` § 1).                                                                               |
| **„Naprawiać przy okazji" cudzego kodu**                                   | `AGENTS.md` § 2.1. Osobne zadanie, osobny PR; problem zgłaszasz, nie naprawiasz po cichu.                                                                                         |
| **Wypisywać kodów OTP i pełnych e-maili w logach**                         | Kod OTP to jednorazowy sekret równoważny hasłu; e-maile maskuj: `j***@example.com` (`ADR-0010` § 9, `AGENTS.md` § 5).                                                             |
| **Używać `v-html` na treści użytkownika**                                  | XSS. Także w popupach Leaflet — tam składanie HTML z danych to stored XSS (`docs/recon/01-frontend-audit.md`, dług nr 15).                                                        |
| **Wyłączać reguł dostępu „na czas testów"**                                | Test, który wymaga wyłączenia bezpieczeństwa, jest źle napisany (`AGENTS.md` § 5).                                                                                                |
| **Wstawiać `border-radius`/kolorów heksadecymalnych w komponentach**       | Niezmiennik designu: promień 0 z jednej zmiennej SASS, kolory wyłącznie z tokenów motywu (`AGENTS.md` § 8.3, `ADR-0004` § 2).                                                     |
| **Używać tagu `latest` w obrazach Docker**                                 | Wersje przypięte; `latest` = niewersjonowalne wdrożenie (`ADR-0009` § 5).                                                                                                         |
| **Zostawiać `// TODO` bez numeru issue**                                   | Dozwolona forma: `// ponytail: <co odroczone> — <dlaczego> — issue #123` (`AGENTS.md` § 2.4).                                                                                     |
| **Robić `git add .` bez przeglądu**                                        | Zawsze `git status` + `git diff --staged` (`AGENTS.md` § 4.3).                                                                                                                    |
| **Wymuszać push (`--force`) na gałęzi współdzielonej**                     | Wymaga zgody i ostrzeżenia o konsekwencjach; operacja nieodwracalna (`AGENTS.md` § 3.5, § 13).                                                                                    |

---

## 8. Docker

Wszystkie polecenia korzystają z jednego pliku compose:
`infra/docker/docker-compose.yml` `[PLANOWANE — K1]`. Skróty z `package.json`
robią dokładnie to samo co komendy `docker compose` poniżej.

### 8.1 Podniesienie i zatrzymanie

```bash
npm run docker:up                                   # = docker compose -f infra/docker/docker-compose.yml up -d --build
docker compose -f infra/docker/docker-compose.yml ps        # stan usług i porty
npm run docker:down                                 # zatrzymanie i usunięcie kontenerów; WOLUMENY ZOSTAJĄ
```

```powershell
npm run docker:up
docker compose -f infra/docker/docker-compose.yml ps
npm run docker:down
```

### 8.2 ⛔ `docker compose down -v` — UTRATA DANYCH LOKALNYCH

```bash
docker compose -f infra/docker/docker-compose.yml down -v
```

Flaga `-v` usuwa **wolumeny**, czyli lokalną bazę SQLite, backupy i klucz podpisu
tokenów PocketBase (`ADR-0002` § 2). Po tym poleceniu lokalne dane nie istnieją —
nie ma czego odzyskać bez kopii. Uruchamiaj je wyłącznie wtedy, gdy **chcesz** zacząć
od zera i wiesz, że stracisz: konto administratora, dane testowe, zapisane punkty.

Przed każdą operacją niszczącą zrób kopię:

```bash
docker compose -f infra/docker/docker-compose.yml exec api /pb/pocketbase backup
```

### 8.3 Logi

```bash
npm run docker:logs                                                  # wszystko, na żywo
docker compose -f infra/docker/docker-compose.yml logs -f api        # tylko API (tu szukaj informacji o OTP/SMTP)
docker compose -f infra/docker/docker-compose.yml logs --tail=200 api
docker compose -f infra/docker/docker-compose.yml logs --tail=100 web
```

### 8.4 Wejście do kontenera

```bash
docker compose -f infra/docker/docker-compose.yml exec api /bin/sh
docker compose -f infra/docker/docker-compose.yml exec api /pb/pocketbase --help
docker compose -f infra/docker/docker-compose.yml ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
```

Jeżeli obraz nie zawiera `/bin/sh`, użyj `docker exec -it <id-kontenera> <polecenie>`
(`docker ps` pokaże identyfikatory).

### 8.5 Reset lokalnej bazy (celowe wyczyszczenie)

Wariant A — usuń wolumen (najpewniejszy):

```bash
npm run docker:down
docker volume ls | grep pb_data                # PowerShell: docker volume ls | Select-String "pb_data"
docker volume rm <nazwa-wolumenu>              # dokładna nazwa zależy od projektu compose [K1]
npm run docker:up
npm run pb:migrate
npm run pb:seed
```

Wariant B — gdy `pb_data` jest montowane jako katalog (bind mount) w dev:

```bash
npm run docker:down
rm -rf "apps/api/pb_data"       # PowerShell: Remove-Item -Recurse -Force "apps/api/pb_data"
npm run docker:up
npm run pb:migrate
npm run pb:seed
```

Sprawdź, który wariant dotyczy Twojego środowiska: `docker volume ls` pokaże wolumen,
a `docker compose -f infra/docker/docker-compose.yml config` pokaże sekcję `volumes`.

---

## 9. Rozwiązywanie problemów

| Objaw                                                           | Najczęstsza przyczyna                                                       | Rozwiązanie                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev` kończy się błędem o brakującym skrypcie/workspace | niepełny `npm install` albo uruchomienie spoza katalogu głównego            | `npm install` w katalogu głównym, potem `npm ls --workspaces`; pracuj zawsze z katalogu głównego                                                                                                                                                                                                                        |
| Port 5173 / 5174 / 8080 / 8090 zajęty                           | poprzednia sesja dev-servera albo kontener, który nie został zatrzymany     | `docker compose -f infra/docker/docker-compose.yml ps`; PowerShell: `netstat -ano \| Select-String ":8090"` → `Stop-Process -Id <PID>`; bash: `lsof -i :8090` → `kill <PID>`. ⛔ Nie zmieniaj portów w konfiguracji (`AGENTS.md` § 11)                                                                                  |
| Biała strona po `npm run docker:up`                             | nieudany build frontendu albo brak `index.html` w obrazie                   | `docker compose -f infra/docker/docker-compose.yml ps` (szukaj `unhealthy`/`exited`), potem `... logs --tail=100 web` i `... logs --tail=100 caddy`; wejdź przez <http://localhost:8080>, nie przez 5173                                                                                                                |
| Service worker serwuje starą wersję aplikacji                   | poprzedni build zapisał cache i SW                                          | DevTools → **Application → Service Workers → Unregister**, potem **Application → Storage → Clear site data**, na końcu twarde odświeżenie `Ctrl+Shift+R`. W dev SW nie jest rejestrowany (tylko w buildzie produkcyjnym — `ADR-0005`, konsekwencje negatywne)                                                           |
| Brak e-maila z kodem OTP                                        | SMTP nieskonfigurowany, zły nadawca albo wiadomość w spamie                 | 1) sprawdź spam; 2) sprawdź `.env`: `SMTP_MODE`, `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM`, `MAIL_API_KEY`; 3) `docker compose ... logs --tail=200 api`; 4) panel <http://localhost:8090/_/> → Logs. W dev kod trafia **do konsoli serwera**, nigdy do odpowiedzi API (`ADR-0010` § 9)                                      |
| Kod OTP odrzucony mimo poprawnego wpisania                      | zła strefa czasowa kontenera — kod liczy się w UTC                          | `docker compose -f infra/docker/docker-compose.yml exec api printenv TZ` → musi być `UTC`; popraw `TZ=UTC` w `.env` i podnieś kontenery ponownie. Kod jest ważny 15 minut (`ADR-0003` § 2)                                                                                                                              |
| Po „wyślij ponownie" stary kod przestał działać                 | błąd implementacji — kontrakt mówi inaczej                                  | Zgłoś issue: ponowne żądanie kodu **nie unieważnia** poprzedniego kodu przed upływem 15 minut (`ADR-0003` § 3)                                                                                                                                                                                                          |
| „Za dużo prób" / kod przestaje być przyjmowany                  | przekroczone limity: 5 prób na kod, 5 wysyłek na godzinę, 1 wysyłka na 60 s | Odczekaj i zamów nowy kod. Limity są wymagane i celowe (`ADR-0003` § 5) — nie wyłączaj ich w kodzie ani w testach                                                                                                                                                                                                       |
| `npm install` kończy się błędami `ERESOLVE`/`EPERM`/`ENOTEMPTY` | resztki poprzedniej instalacji albo pliki zablokowane przez dev-server      | Zamknij dev-servery, usuń `node_modules` i `package-lock.json` (`Remove-Item -Recurse -Force "node_modules","package-lock.json"` / `rm -rf node_modules package-lock.json`), `npm cache verify`, `npm install`. ⛔ Nie używaj `--force` ani `--legacy-peer-deps` bez uzasadnienia w PR                                  |
| `npm install` nie zainstalował zależności prototypu             | `legacy/pielgrzym-vue` nie jest workspace'em (`ADR-0001`)                   | Wejdź do katalogu i zainstaluj osobno: `cd "legacy/pielgrzym-vue" && npm install`                                                                                                                                                                                                                                       |
| Migracja nie przechodzi                                         | migracja napisana pod istniejącą bazę, a nie pod czystą                     | Uruchom `npm run pb:migrate` i wklej pełny błąd do issue. Migracja musi przechodzić na **pustej** bazie (`ADR-0006` § 8). ⛔ Nie edytuj migracji, która poszła na produkcję — pisz nową                                                                                                                                 |
| CORS / `Failed to fetch` w konsoli przeglądarki                 | brak `.env`, zły `VITE_PB_URL` albo dev-server nie widzi zmiany             | `Copy-Item ".env.example" ".env"` (`cp` w bash), ustaw `VITE_PB_URL=http://localhost:8090`, **zrestartuj dev-server** (zmienne `VITE_*` są wstrzykiwane przy starcie). Odpowiedzi uwierzytelniania i zapisu **nigdy** nie są cache'owane (`ADR-0005` § 2)                                                               |
| 404 po odświeżeniu głębokiego linku, np. `/spiewnik/barka`      | brak fallbacku SPA dla trybu history                                        | Caddy musi mieć `try_files {path} /index.html` dla web **i** osobny blok `handle /admin/*` dla admina (`ADR-0007` § 3). Do każdego nowego ekranu dodaj test E2E, który wchodzi na głęboki adres i odświeża stronę                                                                                                       |
| Brak dostępu do `/admin/` (404 albo przekierowanie na login)    | zły `base` w Vite (musi być `/admin/`) albo brak roli `admin`               | Sprawdź `base: '/admin/'` w konfiguracji Vite i `createWebHistory(import.meta.env.BASE_URL)` w routerze admina (`ADR-0007` § 2). Rola `admin` jest polem rekordu użytkownika — nadaje ją administrator systemu. Sam brak linku to nie zabezpieczenie (`ADR-0007` § 6); lokalnie admin działa na <http://localhost:5174> |
| Stara wersja aplikacji na telefonie, choć wdrożenie się udało   | nowy service worker czeka na zgodę użytkownika                              | To zamierzone: `registerType: 'prompt'` bez automatycznego `skipWaiting` (`ADR-0005` § 5). Kliknij pasek „Dostępna nowa wersja — odśwież"; przy testach wyczyść dane witryny                                                                                                                                            |
| Testy E2E padają lokalnie, w CI są zielone                      | brak działającego stacku albo brak przeglądarek Playwright                  | `npm run docker:up` → `npx playwright install --with-deps` → `npx playwright test`. E2E działa przeciwko prawdziwemu stackowi, nie przeciwko mockom (`ADR-0006`, poziom 4)                                                                                                                                              |
| `git status` pokazuje `.env`, `pb_data` albo `dist`             | plik powstał, ale reguła `.gitignore` nie działa tak, jak myślisz           | Sprawdź regułę: `git check-ignore -v "<ścieżka>"`. ⛔ Nie commituj takich plików; jeśli już są w indeksie: `git rm --cached "<ścieżka>"`                                                                                                                                                                                |
| `npm run lint` zgłasza błędy w plikach, których nie ruszałeś    | zaległości w cudzym kodzie                                                  | napraw tylko swoje pliki (`npx eslint <plik>`); cudze błędy zgłoś jako osobne issue, nie naprawiaj przy okazji (`AGENTS.md` § 2.1)                                                                                                                                                                                      |
| Zmiana w `.env` nie działa                                      | dev-server albo kontener czyta zmienne tylko przy starcie                   | Zrestartuj: `Ctrl+C` i `npm run dev` dla Vite; `npm run docker:down && npm run docker:up` dla kontenerów                                                                                                                                                                                                                |

---

## 10. Gdzie co jest

| Katalog                 | Odpowiedzialność                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `apps/api/`             | PocketBase: `migrations/` (schema), `hooks/` (logika, wysyłka OTP), `seed/` (dane startowe) |
| `apps/web/`             | SPA/PWA pielgrzyma: `src/{components,views,stores,router,features,locales}`                 |
| `apps/admin/`           | SPA organizatora: struktura jak `apps/web`, tabela server-side                              |
| `packages/shared/`      | typy domenowe, walidacja zod, stałe, locale — **zero** zależności od Vue                    |
| `packages/api-client/`  | klient PocketBase + typowane repozytoria per kolekcja                                       |
| `packages/ui/`          | motyw Vuetify + komponenty domenowe wspólne dla obu aplikacji                               |
| `infra/docker/`         | `docker-compose.yml`, Dockerfile'e, healthchecki                                            |
| `infra/caddy/`          | `Caddyfile` — reverse proxy, HTTPS, fallback SPA                                            |
| `infra/scripts/`        | `backup.sh`, `restore.sh`, `smoke.sh`                                                       |
| `docs/adr/`             | decyzje architektoniczne — obowiązkowe przed kodem                                          |
| `docs/architecture/`    | opis systemu, model danych, RODO, operacje                                                  |
| `docs/backlog/`         | backlog: epiki i zadania (źródło GitHub Issues)                                             |
| `docs/recon/`           | analizy wejściowe (audyt prototypu, specyfikacja designu, ewaluacje) — materiał historyczny |
| `docs/reference/`       | mockupy designu — **nie edytujemy**, to materiał referencyjny                               |
| `docs/migracja/`        | plan przenoszenia prototypu do `apps/web`                                                   |
| `docs/superpowers/`     | specyfikacje i plany wykonawcze prototypu                                                   |
| `legacy/pielgrzym-vue/` | prototyp sprzed przebudowy — **tylko czytać**, nie rozwijać                                 |
| `scripts/`              | skrypty repo (walidacje, generowanie issues)                                                |
| `tests/e2e/`            | testy Playwright                                                                            |
| `tests/integration/`    | testy przeciwko PocketBase w kontenerze                                                     |

Czego **nie** umieszczasz i gdzie to przenieść: logika biznesowa w komponencie →
`packages/shared` lub store; `fetch`/`pb.collection(...)` w komponencie →
`packages/api-client`; stałe konfiguracyjne w kodzie → `.env` + `import.meta.env`;
nowy plik w katalogu głównym repo → wymaga uzasadnienia (`AGENTS.md` § 6).

---

## 11. Pierwsze dwa tygodnie

Plan dzień po dniu. Każdy etap ma kryterium „umiem to sam" — etap jest
skończony, gdy spełniasz kryterium bez podpowiedzi.

| Kiedy     | Co robisz                                                                                                                                                  | Kryterium „umiem to sam"                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Dzień 1   | Instalacja i stack (rozdział 3): `npm install`, `cp .env.example .env`, `npm run docker:up`, `npm run pb:migrate`, `npm run pb:seed`; potem `npm run test` | stack odpowiada na <http://localhost:8080>, testy zielone; podnoszę stack od zera bez podpowiedzi                                 |
| Dzień 2   | Lektura: `docs/adr/` (`ADR-0001`…`ADR-0017`) i `docs/architecture/model-danych.md` § 3–4                                                                   | wypisuję trzy rzeczy, które mnie zaskoczyły (notatka dla opiekuna); wskazuję, gdzie leży schema (migracje) i gdzie reguły dostępu |
| Dzień 3   | Małe zadanie z etykietą `dobry-start`: pełny cykl z rozdziału 4.4 na jednej zmianie                                                                        | PR przeszedł zielone checki; przechodzę cykl gałąź → test → PR sam                                                                |
| Dni 4–5   | Pierwsze zadanie z backlogu z pełnym dowodem wykonania (polecenia + wyniki w opisie PR)                                                                    | opis PR zawiera dowód, recenzent nie pyta „a gdzie wynik testów"                                                                  |
| Tydzień 2 | Zadanie dotykające dwóch obszarów (np. front + test) oraz przegląd cudzego PR-a (rozdział 6.4)                                                             | mój przegląd zawiera konkretny komentarz z `plik:linia`, a nie samo „LGTM"                                                        |

Cykl pracy w skrócie (szczegóły: rozdziały 4–6):

1. `git switch -c feat/<krótki-opis> master`.
2. Test, który **najpierw failuje** → implementacja → test zielony.
3. Bramka lokalna: `npm run lint && npm run typecheck && npm run test`.
4. Commit w Conventional Commits (rozdział 5).
5. **Push i PR tworzy człowiek** (`AGENTS.md` § 3) — agent przygotowuje gałąź
   i gotowe polecenie `gh pr create`; bez wyraźnej zgody w tej rozmowie nic nie
   jest wypychane na GitHub.

---

## 12. Procedury krok po kroku

Każda procedura ma dokładnie jedno miejsce — tutaj. Inne dokumenty linkują do
procedury, nie kopiują jej. Konwencja nagłówka: `### Procedura <N> — <nazwa>`,
potem `**Cel:**`, numerowane kroki i `**Dowód:**` (co wkleić do PR).
Kompletność pilnuje skrypt `node scripts/check-contributing.mjs` (kod 1, gdy
procedura ma mniej niż 3 kroki albo brakuje jej celu lub dowodu).

### Procedura 1 — Service worker serwuje starą wersję

**Cel:** Wymusić pobranie świeżej wersji aplikacji, gdy przeglądarka trzyma starą z service workera.

1. Otwórz DevTools (`F12`) → karta **Application** → **Service Workers** i kliknij
   **Unregister** dla każdego workera na tym `origin` (dwa workery na tym samym
   `scope` to konflikt — patrz `ADR-0005` § 5).
2. W tej samej karcie **Application** → **Storage** kliknij **Clear site data**
   (czyści cache zapisany przez build z `apps/web/dist/`), potem zamknij kartę.
3. Odśwież twardo (`Ctrl+Shift+R`), otwórz DevTools → **Application** →
   **Service Workers** i sprawdź, że lista jest pusta, a wersja w stopce aplikacji
   odpowiada świeżemu buildowi (`npm run build --workspace @ordynariat/web`).
4. Jeśli problem wraca po rebuildzie, porównaj `scope` w DevTools z opcją
   `registerType` w konfiguracji Vite w `apps/web/` (szukaj `registerType` w plikach
   konfiguracyjnych) — stary worker spod innego `scope` przeżywa rebuild.

**Dowód:** zrzut ekranu z DevTools (Application → Service Workers: brak rejestracji) wklejony do PR.

Dotyczy wyłącznie buildów — w dev service worker nie jest rejestrowany.

### Procedura 2 — Dodanie ikony

**Cel:** Dodać ikonę tak, żeby działała offline, bez dokładania ~400 kB fontu MDI do bundla.

1. Znajdź nazwę glifu (`mdi-*`) w pakiecie `@quasar/extras/mdi-v7` i dopisz import
   oraz wpis do mapy `pilgrimIcons` w `apps/web/src/icon-set.ts` (klucz to nazwa
   używana w `icon="..."` w szablonach).
2. Użyj ikony w szablonie (`icon="mdi-twoja-ikona"`); nie importuj CSS fontu ani
   URL-i Google Fonts — pilnuje tego test `apps/web/src/pwa/__tests__/icons.spec.ts`
   (każda nazwa `mdi-*` w `*.ts`/`*.vue` musi mieć wpis w mapie).
3. Uruchom `npx vitest run "apps/web/src/pwa/__tests__/icons.spec.ts"`, potem pełny
   build (`npm run build --workspace @ordynariat/web`) i sprawdź budżet poleceniem
   `node scripts/check-bundle-size.mjs` (limit initial JS 250 kB gzip, `AGENTS.md` § 8.4).

**Dowód:** wynik testu ikon i `check-bundle-size.mjs` wklejone do PR.

### Procedura 3 — Nowa kolekcja w bazie

**Cel:** Dodać kolekcję tak, żeby schema, reguły dostępu, dokumentacja i testy były zgodne.

1. Dopisz migrację w `apps/api/migrations/` (schema wyłącznie plikami migracji —
   `ADR-0002` § 3); schema nie zmieniasz klikaniem w panelu `http://localhost:8090/_/`.
2. Dopisz reguły dostępu w `apps/api/migrations/1751000400_access_rules.js` i opisz
   je w `docs/architecture/model-danych.md` § 4 (osobny plik
   `docs/architecture/reguly-dostepu.md` nie istnieje — nie twórz drugiego miejsca
   na ten sam opis).
3. Dopisz test negatywny „użytkownik A nie widzi danych B" w
   `tests/integration/access-rules.test.mjs` i uruchom `npm run test:integration`.
4. Jeśli kolekcja zawiera dane osobowe, dopisz wiersz do rejestru w
   `docs/architecture/rodo.md` (podstawa, retencja) i dopisz kolekcję do ERD w
   `docs/architecture/model-danych.md` § 5 (generator `npm run erd` `[PLANOWANE — N-04]`).

**Dowód:** wynik `npm run test:integration` i fragment zaktualizowanego ERD wklejone do PR.

### Procedura 4 — Nowy klucz tłumaczenia

**Cel:** Dodać tekst widoczny dla użytkownika wyłącznie przez locale, zgodnie z `ADR-0008`.

1. Dopisz klucz do `apps/web/src/locales/pl.json` (albo
   `apps/admin/src/locales/pl.json`, zależnie od aplikacji) w schemacie
   `<obszar>.<element>.<wariant>`, np. `registration.consent.health`; tekstu nie
   wpisujesz wprost w komponencie.
2. Użyj klucza w komponencie przez `t('...')` i sprawdź, że ten sam klucz istnieje
   we wszystkich plikach locale danej aplikacji.
3. Przeszukaj kod po nowych kluczach (`grep -rho "t('[^']*')" apps/web/src | sort -u`)
   i porównaj z kluczami w `pl.json` — każdy użyty klucz musi istnieć, każdy
   wpisany musi być użyty (dedykowany test brakujących kluczy powstaje w T-13).
4. Uruchom `npm run test` i `npm run typecheck`.

**Dowód:** wynik testów oraz lista dodanych kluczy wklejone do PR.

### Procedura 5 — Testy integracyjne lokalnie

**Cel:** Uruchomić testy przeciwko prawdziwemu PocketBase (bez Dockera) i zdiagnozować porażkę bez zgadywania.

1. Ustaw `PB_BIN` na binarkę PocketBase 0.40.5 (w PowerShell `$env:PB_BIN = "C:\...\pocketbase.exe"`,
   w bash `export PB_BIN=...`).
2. Uruchom `npm run test:integration`. `tests/integration/run-all.mjs` stawia świeży PocketBase
   na porcie 8091 (katalog tymczasowy, bez danych deweloperskich), uruchamia wszystkie pliki
   `*.test.mjs` po kolei i na końcu zestaw Vitest. Port 8090 (dev/Docker) nie jest używany.
3. Pojedynczy plik: `node --test tests/integration/<plik>.test.mjs`. Bez `PB_TEST_URL` plik sam
   stawia serwer na porcie 8091 (`tests/integration/_server.mjs`).
4. Gdy test pada na połączeniu albo PocketBase nie startuje, czytaj pełny komunikat i log
   z konsoli; nie zmieniaj portów ani konfiguracji (`AGENTS.md` § 11).
5. Nie używaj `sleep` ani `waitForTimeout` — czekaj na gotowość (np. odpytanie
   `/api/health`) albo asercję z limitem (`ADR-0006`); test ze `sleep` nie
   przechodzi review.

**Dowód:** wynik `npm run test:integration` (liczba testów) wklejony do PR.

### Procedura 6 — Zgłoszenie problemu, którego nie naprawiam

**Cel:** Zgłosić problem tak, żeby nie zginął i nie blokował bieżącego PR-a.

1. Załóż issue z szablonu `.github/ISSUE_TEMPLATE/blad.md` (błąd) albo
   `.github/ISSUE_TEMPLATE/zadanie.md` (praca do wykonania): tytuł z objawem,
   kroki odtworzenia, link do kodu z `plik:linia`.
2. W kodzie nie zostawiaj komentarza odroczenia bez numeru — dozwolona jest
   wyłącznie forma `// ponytail: <co odroczone> — <dlaczego> — issue #123`
   (`AGENTS.md` § 2.4).
3. W opisie bieżącego PR-a dopisz, czego zmiana **nie** obejmuje, z linkiem do
   nowego issue.

**Dowód:** link do issue w opisie PR-a i w komentarzu `// ponytail:`.

---

## 13. Wydanie: jak przygotować release notes

1. Wygeneruj szkic: `node scripts/changelog.mjs --from <tag> --to HEAD`
   `[PLANOWANE — N-10]` (skrypt grupuje commity Conventional Commits w sekcje).
2. Popraw szkic ręcznie: język polski, nagłówki sekcji bez żargonu, linki do issues.
3. Zapisz w `CHANGELOG.md` i zcommituj: `docs(changelog): wydanie X.Y.Z`.
4. Tag (`git tag vX.Y.Z`) i push — **dopiero po wyraźnej zgodzie człowieka**
   (`AGENTS.md` § 3); zgoda na commit to nie zgoda na push.
5. Sprawdź bramką `node scripts/check-changelog.mjs` `[PLANOWANE — N-10]`.

---

## 14. Odnośniki

| Dokument                                     | Czego dotyczy                                                 |
| -------------------------------------------- | ------------------------------------------------------------- |
| `AGENTS.md`                                  | Zasady pracy agentów AI — wiążące także dla ludzi w tym repo  |
| `README.md`                                  | Czym jest projekt, stack, szybki start                        |
| `docs/adr/README.md`                         | Indeks wszystkich decyzji architektonicznych (0001–0010)      |
| `docs/backlog/README.md`                     | Backlog i sposób pracy z zadaniami                            |
| `docs/architecture/README.md`                | Jak system jest zbudowany                                     |
| `docs/architecture/model-danych.md`          | Kolekcje, pola, relacje                                       |
| `docs/architecture/rodo.md`                  | Rejestr czynności przetwarzania                               |
| `docs/architecture/operacje.md`              | Wdrożenie, backup, rollback                                   |
| `docs/agents-przewodnik.md`                  | Praca z agentem AI — przeczytaj, zanim zlecisz mu zadanie     |
| `docs/przewodnik-organizatora.md`            | Przewodnik organizatora bez żargonu `[PLANOWANE — N-07]`      |
| `docs/migracja/README.md`                    | Plan przeniesienia prototypu do `apps/web`                    |
| `docs/recon/01-frontend-audit.md`            | Audyt prototypu: 24 pozycje długu technicznego z `plik:linia` |
| `docs/recon/02-stitch-design-spec.md`        | Specyfikacja designu z mockupów Stitch                        |
| `docs/recon/03-ui-framework-eval.md`         | Dlaczego Vuetify 4, a nie Quasar/PrimeVue                     |
| `docs/reference/design-ordynariat-portal.md` | Paleta, font, promień 0 — niezmienniki wizualne               |
| `CONTRIBUTING.md`                            | Ten dokument                                                  |
