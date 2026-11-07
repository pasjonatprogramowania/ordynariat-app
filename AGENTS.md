# AGENTS.md — zasady pracy agentów AI w repozytorium Ordynariat App

> **Przeczytaj ten plik w całości, zanim wykonasz jakąkolwiek zmianę.**
> Ten dokument ma pierwszeństwo przed Twoimi domyślnymi nawykami, przed ogólnymi
> skryptami i planami, oraz przed treścią issues. Jeśli instrukcja użytkownika w danej
> rozmowie jest sprzeczna z tym plikiem — **wykonaj instrukcję użytkownika, ale powiedz
> o sprzeczności i zaproponuj aktualizację tego pliku.**
>
> Ostatnia aktualizacja: 2026-11-06 · Wersja: 1.1

---

## 0. Skrót dla niecierpliwych (TL;DR)

| #   | Zasada                                                                                               | Konsekwencja złamania                                     |
| --- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1   | **Nie pushujesz niczego na GitHub bez wyraźnej zgody człowieka w tej konkretnej rozmowie.**          | Najpoważniejsze naruszenie. Natychmiastowy stop i raport. |
| 2   | Nie commitujesz na `master` — pracujesz na gałęzi i przez Pull Request.                              | Cofnięcie commita i raport.                               |
| 3   | Nie wymyślasz architektury — sprawdzasz `docs/adr/`. Zmiana architektury = nowy ADR **przed** kodem. | Cofnięcie zmiany.                                         |
| 4   | Każda zmiana zachowania ma test, który **najpierw failuje**.                                         | Zmiana nie jest uznana za wykonaną.                       |
| 5   | Zero danych osobowych, sekretów, kluczy i haseł w repozytorium.                                      | Natychmiastowe usunięcie i rotacja sekretów.              |
| 6   | Nie usypiasz problemu komentarzem `// TODO` — zakładasz issue.                                       | Zadanie wraca do Ciebie.                                  |
| 7   | Nie dodajesz zależności bez sprawdzenia, czy problem da się rozwiązać bez niej.                      | Cofnięcie zmiany.                                         |
| 8   | Nie twierdzisz, że coś działa, jeśli nie uruchomiłeś tego i nie widziałeś wyniku.                    | Raport uznany za nieważny.                                |

---

## 1. Czym jest ten projekt

**Ordynariat App** — system informatyczny wspierający organizację pielgrzymek
Ordynariatu Polowego Wojska Polskiego. Trzy części:

| Część                | Katalog      | Kto używa   | Co robi                                                                  |
| -------------------- | ------------ | ----------- | ------------------------------------------------------------------------ |
| API + baza           | `apps/api`   | —           | PocketBase: dane, uwierzytelnianie OTP, reguły dostępu, migracje         |
| Aplikacja pielgrzyma | `apps/web`   | pielgrzym   | plan, modlitwy, śpiewnik, mapa, zapis na pielgrzymkę, własne konto       |
| Panel organizatora   | `apps/admin` | organizator | tabele danych, edycja treści, lista uczestników, przełącznik pielgrzymek |

Kontekst biznesowy, którego **nie wolno zgubić** w implementacji:

- Użytkownicy to w większości **osoby nietechniczne, 30–70 lat, na telefonie**.
  Interfejs musi być czytelny, duże pola dotykowe, jasne komunikaty błędów.
- Aplikacja jest używana **w terenie, bez zasięgu** — offline-first nie jest opcją.
- System obsługuje **wiele pielgrzymek równocześnie** — kontekst pielgrzymki musi być
  widoczny w każdej chwili, żeby nikt nie edytował danych niewłaściwej pielgrzymki.
- Logowanie to **kod OTP na e-mail**. Nie ma haseł, nie ma resetu hasła, nie ma
  ekranu rejestracji z hasłem. Nie „popraw" tego, dodając hasło.

---

## 2. Zasady nadrzędne

### 2.1 Minimalna zmiana, która rozwiązuje problem

- Zmieniasz **tylko to**, co jest konieczne do realizacji zadania.
- Zakaz „przy okazji": reformatowania całych plików, przenoszenia kodu, zmiany nazw,
  aktualizacji niepowiązanych zależności, dodawania abstrakcji „na przyszłość".
- Jeśli widzisz inny problem — **nie naprawiasz go po cichu**. Zgłaszasz go
  (issue lub informacja w odpowiedzi). Osobne zadanie, osobny PR.
- **YAGNI.** Nie budujesz elastyczności, której nikt nie potrzebuje. Trzy podobne
  linijki są lepsze niż jedna abstrakcja użyta trzy razy.

### 2.2 Czytasz, zanim piszesz

Przed pierwszą zmianą w obszarze, którego nie znasz:

1. `docs/adr/` — czy decyzja już zapadła? (Numery 0001–0010 są istotne dla prawie każdego zadania.)
2. `docs/architecture/README.md` — jak system jest zbudowany i dlaczego.
3. Kod, który zamierzasz zmienić — **w całości**, razem z testami.
4. `docs/backlog/` — czy istnieje zadanie, które to opisuje, i jakie ma kryteria akceptacji.

Nie zgadujesz nazw kolekcji, pól, ścieżek ani endpointów. Sprawdzasz w migracjach
(`apps/api/migrations/`) i w `packages/api-client/`.

### 2.3 Dowód zamiast zapewnienia

Zadanie jest wykonane wtedy, gdy **widać wynik polecenia**, a nie wtedy, gdy kod
„wygląda dobrze". W rapie końcowym podajesz:

- dokładne polecenia, które uruchomiłeś,
- ich wynik (fragment wyjścia, nie parafrazę),
- listę plików zmienionych z krótkim opisem zmiany.

Zakazane sformułowania: „powinno działać", „prawdopodobnie przechodzi",
„testy powinny być zielone", „zaimplementowano zgodnie z wymaganiami" (bez dowodu).

### 2.4 Nie usypiasz problemów

- `// TODO: dokończyć` w kodzie **bez numeru issue** jest błędem w przeglądzie.
- Dozwolony komentarz odroczenia ma dokładnie tę postać:
  `// ponytail: <co odroczone> — <dlaczego> — issue #123`
- Świadomy dług techniczny zapisujesz w ADR-ze (jako konsekwencję negatywną)
  albo w issue z etykietą `dlug-techniczny`.

### 2.5 Język

- **Kod, nazwy zmiennych, funkcji, typów, plików:** po angielsku.
- **Komentarze, dokumentacja, treść issues, komunikaty commitów (opis), UI:** po polsku.
- **Komunikaty commitów:** Conventional Commits po angielsku (`feat(auth): add OTP resend cooldown`).

---

## 3. ⛔ ZASADA KRYTYCZNA: zgoda człowieka przed operacjami na GitHubie

> **Ta sekcja jest najważniejsza w całym dokumencie. Przeczytaj ją dwa razy.**

### 3.1 Zakaz automatycznego pushu

**Agent NIE MOŻE wykonać żadnej operacji zapisującej do zdalnego repozytorium bez
wyraźnej, jednorazowej zgody człowieka udzielonej w tej samej rozmowie.**

Operacje wymagające zgody (lista nie jest zamknięta):

| Operacja                           | Przykład                                                 |
| ---------------------------------- | -------------------------------------------------------- |
| Wypchnięcie commitów               | `git push`, `git push -u origin <branch>`                |
| Wymuszone wypchnięcie              | `git push --force`, `--force-with-lease`                 |
| Wypchnięcie tagów                  | `git push --tags`, `git push origin v1.0.0`              |
| Utworzenie/aktualizacja PR         | `gh pr create`, `gh pr merge`, `gh pr edit`              |
| Zamknięcie/scalenie PR             | `gh pr close`, `gh pr merge`                             |
| Utworzenie/edycja/zamknięcie issue | `gh issue create`, `gh issue edit`, `gh issue close`     |
| Zmiana ustawień repozytorium       | `gh repo edit`, ochrona gałęzi, sekrety, współpracownicy |
| Publikacja pakietu lub obrazu      | `npm publish`, `docker push`                             |
| Zmiana zdalnych referencji         | `git remote add/remove/set-url`                          |

### 3.2 Jak wygląda poprawna zgoda

Zgoda musi być:

1. **Wyraźna** — „tak, wypchnij", „możesz zrobić push", „zatwierdzam utworzenie issues".
   Nie jest zgodą: milczenie, „ok" po opisie czegoś innego, wcześniejsza zgoda
   w innej rozmowie, zgoda na commit.
2. **Aktualna** — udzielona w tej samej rozmowie, po tym jak agent pokazał, **co**
   dokładnie zostanie wypchnięte.
3. **Konkretna** — dotyczy wskazanej operacji i wskazanego zakresu. Zgoda na push
   gałęzi `feat/x` **nie** obejmuje pushu na `master`, utworzenia PR-a ani tagu.

### 3.3 Obowiązkowa procedura przed prośbą o zgodę

Zanim poprosisz o zgodę, **zawsze** przedstawiasz człowiekowi:

```
ZAMIERZAM WYKONAĆ OPERACJĘ NA GITHUBIE — proszę o zgodę.

Operacja:   git push -u origin feat/auth-otp
Repozytorium: github.com/pasjonatprogramowania/ordynariat-app (PRIVATE)
Gałąź:      feat/auth-otp -> origin/feat/auth-otp
Commity do wypchnięcia: 4
  - a1b2c3d feat(auth): add OTP request endpoint
  - ...
Zmienione pliki (podsumowanie): 12 plików, +480 / -95
Testy:      npm run test -> 47 passed (wklej fragment wyniku)
Ryzyko:     brak zmian w danych; nowa zależność: vue-i18n
Czego NIE obejmuje ta zgoda: utworzenia PR-a, pushu na master, tagu.
```

Dopiero po uzyskaniu zgody wykonujesz operację — i **tylko** tę, na którą uzyskano zgodę.

### 3.4 Czego zgoda nie wymaga

Bez zgody możesz (i powinieneś):

- tworzyć i przełączać **lokalne** gałęzie,
- robić **lokalne** commity (`git add`, `git commit`) — dopóki nie są wypychane,
- uruchamiać testy, lint, build, `docker compose up` lokalnie,
- czytać zdalne repozytorium (`git fetch`, `gh repo view`, `git log origin/master`),
- tworzyć pliki, w tym `docs/backlog/**/*.md` z treścią issues,
- generować gotowe polecenia `gh issue create` do wykonania przez człowieka.

### 3.5 Sytuacje szczególne

- **Historia zawiera sekret** (klucz, hasło, token): **nie pushuj**. Zatrzymaj się,
  poinformuj człowieka, zaproponuj rotację sekretu i przepisanie historii
  (`git filter-repo`). Sekret w historii gita jest sekretem spalonym.
- **Repozytorium jest publiczne**, a zadanie dotyczy danych osobowych: odmów pushu
  i wyjaśnij dlaczego.
- **Ktoś inny wypchnął zmiany** na twoją gałąź: `git fetch` i rebase. **Nigdy
  `--force`** na gałęzi współdzielonej bez zgody i ostrzeżenia o konsekwencjach.
- **Operacja nieodwracalna** (force push, usunięcie gałęzi, przepisanie historii):
  wymagaj potwierdzenia z opisem konsekwencji, nawet jeśli masz zgodę na push.

---

## 4. Praca z gitem

### 4.1 Gałęzie

Wzorzec: `<typ>/<krótki-opis-kebab-case>`, np.:

```
feat/otp-email-login
fix/pwa-manifest-base-path
docs/adr-0011-quasar-reconsideration
chore/ci-cache-npm
refactor/split-api-client
```

- Gałąź odchodzi od aktualnego `master`.
- Jedna gałąź = jedno zadanie z backlogu. Nie łączysz dwóch niezwiązanych zadań.
- `master` jest chroniony: tylko przez Pull Request.

### 4.2 Commity — Conventional Commits

```
<typ>(<zakres>): <opis w trybie rozkazującym, po angielsku>

[opcjonalne ciało: co i dlaczego, po polsku]
[opcjonalne stopki: Closes #123, Refs #456, BREAKING CHANGE: ...]
```

Typy: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`,
`ci`, `chore`, `revert`.

Zakresy w tym repo: `api`, `web`, `admin`, `ui`, `shared`, `api-client`,
`infra`, `ci`, `docs`, `adr`, `deps`.

Przykłady:

```
feat(api): add pilgrimage participant access rules

Reguła: uczestnik widzi wyłącznie własny rekord, organizator
widzi wszystkie rekordy pielgrzymki, do której jest przypisany.

Closes #42
```

```
fix(web): keep OTP countdown after page reload

Stan "kod wysłany" był tracony przy odświeżeniu, przez co użytkownik
mógł wysłać kolejny kod przed upływem 60 s i zgubić pierwszy.

Refs #51
```

### 4.3 Zasady commitów

- **Jeden commit = jedna logiczna zmiana.** Commit „poprawki po review" jest błędem —
  poprawki robisz `git commit --amend` (jeśli nie wypchnięte) albo osobnym commitem
  z opisem, co poprawiono.
- **Zawsze zielony build.** Każdy commit musi przechodzić `lint`, `typecheck` i `test`.
  Nie commitujesz „na chwilę", żeby potem naprawić.
- **Nie commitujesz plików generowanych** ani `node_modules`, `dist`, `pb_data`, `.env`.
- **Nie commitujesz `git add .`** bez sprawdzenia `git status` i `git diff --staged`.
  To najczęstsza droga do wycieku sekretu.
- Duży plik binarny (> 1 MB) — nie commitujesz bez zgody; patrz `legacy/*.zip`.

### 4.4 Cordova / Android — osobny branch

- Zmiany związane z Cordovą i buildem Android (`src-cordova/`, `scripts/build-mobile.mjs`,
  pluginy, konfiguracja natywna, ADR-0032) rozwijamy **wyłącznie** na branchu
  `feat/android-cordova`.
- **Nie pushujemy ich na `master`, nie tworzymy PR ani nie mergujemy** do momentu
  wyraźnej zgody człowieka w tej samej rozmowie. Zgoda na push innych zmian nie
  obejmuje Cordovy.
- Pozostałe zmiany (web, API, dokumentacja procesu) mogą trafić na `master` zgodnie
  z poleceniem człowieka.
- Wyjątek: poprawka bezpieczeństwa w Cordovie wymagająca natychmiastowego wdrożenia —
  wtedy najpierw pytamy człowieka, nawet jeśli branch jest już gotowy.

---

## 5. Zasady bezpieczeństwa i danych

| Zakaz                                                                      | Dlaczego                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Sekrety, klucze API, hasła, tokeny w kodzie lub w plikach repo             | Wyciek jest nieodwracalny, nawet po usunięciu commita                |
| Rzeczywiste dane osobowe w seedach, testach, zrzutach ekranu, dokumentacji | RODO; repo jest współdzielone z agentami i kopiowane do środowisk CI |
| Pełne adresy e-mail w logach                                               | Maskuj: `j***@example.com`                                           |
| Kody OTP w logach, odpowiedziach API, telemetrii                           | Kod to jednorazowy sekret równoważny hasłu                           |
| `console.log` z danymi użytkownika w kodzie produkcyjnym                   | Trafia do logów przeglądarki i systemów monitoringu                  |
| Wyłączanie reguł dostępu „na czas testów" w kodzie produkcyjnym            | Test, który wymaga wyłączenia bezpieczeństwa, jest źle napisany      |
| `v-html` na treści pochodzącej od użytkownika                              | XSS                                                                  |
| Wywołania do zewnętrznych API bez zgody użytkownika (telemetria)           | RODO i zaufanie                                                      |

Dane do testów i seedów: wyłącznie fikcyjne, w domenie `example.com` / `example.org`
(zarezerwowane przez IANA) i z nazwiskami oczywiście przykładowymi.

Szczegóły: [ADR-0010](docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md).

---

## 6. Struktura repozytorium i gdzie co umieścić

```
apps/api/           PocketBase: migrations/ (schema), hooks/ (logika), seed/ (dane startowe)
apps/web/           SPA pielgrzyma: src/{components,views,stores,router,features,locales}
apps/admin/         SPA organizatora: struktura jak apps/web
packages/shared/    typy domenowe, walidacja zod, stałe, locale — ZERO zależności od Vue
packages/api-client/ klient PocketBase + typowane repozytoria per kolekcja
packages/ui/        motyw Quasara + komponenty domenowe wspólne dla obu appek
infra/docker/       docker-compose.yml, Dockerfile'e
infra/caddy/        Caddyfile
infra/scripts/      backup.sh, restore.sh, smoke.sh
docs/adr/           decyzje architektoniczne (obowiązkowe!)
docs/architecture/  opis systemu, model danych, RODO, operacje
docs/backlog/       zadania/ = 20 pakietów roboczych (źródło GitHub Issues),
                    epiki/   = 121 szczegółowych specyfikacji (rozwinięcie pakietów)
docs/recon/         analizy wejściowe (audyt, design, ewaluacje) — materiał historyczny
docs/reference/     mockupy designu (nie edytujemy — to materiał referencyjny)
legacy/pielgrzym-vue/  prototyp sprzed przebudowy — TYLKO CZYTAĆ, nie rozwijać
scripts/            skrypty repo (walidacje, generowanie issues)
tests/e2e/          Playwright
tests/integration/  testy przeciwko PocketBase w kontenerze
```

### Gdzie czego NIE umieszczać

- ❌ Logika biznesowa w komponencie Vue → `packages/shared` lub store.
- ❌ Wywołania `fetch`/`pb.collection(...)` w komponencie → `packages/api-client`.
- ❌ Stałe konfiguracyjne w kodzie → `.env` + `import.meta.env`.
- ❌ Nowy komponent w `apps/web/src/components`, jeśli użyje go też admin → `packages/ui`.
- ❌ Schema bazy zmieniana klikaniem w panelu PocketBase → plik migracji.
- ❌ Nowy plik w katalogu głównym repo (bez wyjątku wymaga uzasadnienia).

---

## 7. Stack i wersje

| Element           | Wersja / decyzja                                                                                          | ADR                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Node.js           | `>=22` (LTS), `.nvmrc` = 22                                                                               | —                                                |
| Menedżer pakietów | `npm` z workspaces (nie pnpm, nie yarn)                                                                   | [0001](docs/adr/0001-monorepo-npm-workspaces.md) |
| Vue               | 3.5+ (Composition API, `<script setup>`)                                                                  | —                                                |
| Quasar            | **2.x** (przez `@quasar/vite-plugin`; styl wyłącznie z Quasara — zero własnego CSS)                       | [0015](docs/adr/0015-quasar-zamiast-vuetify.md)  |
| Vite              | **8.3+** (vite@^8.3, @vitejs/devtools, vite-plugin-vue-devtools@9 w dev) - build i PWA bez zmian          | [0020](docs/adr/0020-vite-8-vue-devtools-mcp.md) |
| TypeScript        | 5.6+, `strict: true`                                                                                      | —                                                |
| Pinia             | 4.x (setup stores) — wersja zgodna z tym, co zweryfikowano w prototypie (`legacy/pielgrzym-vue` ma 4.0.3) | —                                                |
| Vue Router        | 4.x, **history mode**                                                                                     | [0007](docs/adr/0007-routing-history-mode.md)    |
| vue-i18n          | 10.x, `legacy: false`                                                                                     | [0008](docs/adr/0008-wielojezycznosc.md)         |
| PocketBase        | **0.40.5** (przypięta w `PB_VERSION`)                                                                     | [0002](docs/adr/0002-backend-pocketbase.md)      |
| Testy             | Vitest + `@vue/test-utils` + MSW, Playwright                                                              | [0006](docs/adr/0006-strategia-testow.md)        |
| PWA               | `vite-plugin-pwa` (Workbox)                                                                               | [0005](docs/adr/0005-pwa-offline-first.md)       |
| CI/CD             | GitHub Actions + Docker Compose                                                                           | [0009](docs/adr/0009-cicd-github-actions.md)     |

**Zawsze sprawdzasz dokumentację dla wersji, którą mamy w repo** — nie dla najnowszej
ani nie dla tej, którą pamiętasz. Quasar 2 różni się od 1; PocketBase zmienia API
między wersjami minor.

### Zależności

Dodanie zależności wymaga odpowiedzi na trzy pytania (w opisie PR-a):

1. Czy problem da się rozwiązać **bez** nowej zależności (własny kod < 50 linii,
   standardowa biblioteka, funkcja przeglądarki)?
2. Jaki jest koszt: rozmiar bundla, liczba zależności przechodnich, licencja, aktywność projektu?
3. Kto to utrzyma, gdy autor porzuci projekt?

Zakazane zależności: nieutrzymywane (> 2 lata bez wydania), o niejasnej licencji,
pobierające kod z sieci w runtime, duplikujące funkcje już używane w repo.

---

## 8. Standardy kodu

### 8.1 Vue

- `<script setup lang="ts">` + `defineProps`/`defineEmits` z typami.
- Kolejność bloków w SFC: `<script setup>`, `<template>`, `<style>`.
- Nazwy komponentów: `PascalCase.vue`; w szablonie `<PascalCase />`.
- Nazwy plików kompozycji: `useXxx.ts`.
- **`<style>` domyślnie `scoped`.** Style globalne tylko w `assets/styles/`.
- Zakaz `v-html` na treści użytkownika (patrz § 5).
- `v-for` **zawsze** z `:key` (unikalnym, nie indeksem tablicy).
- Nie używamy Options API w nowym kodzie.
- Logika w komponencie ograniczona do prezentacji; dane z repozytoriów/store'ów.

### 8.2 TypeScript

- `strict: true`. Zakaz `any` (dopuszczalne `unknown` + zawężenie typu).
- Zakaz `as` do „naprawienia" niezgodności typów — poprawiamy typ źródłowy.
- Typy domenowe wyłącznie w `packages/shared/src/types/`; nie definiujemy
  tego samego typu dwa razy w dwóch aplikacjach.
- Walidacja danych z zewnątrz (API, formularz, localStorage) przez **zod** —
  dane z `JSON.parse` są `unknown`, dopóki nie przejdą walidacji.
- `interface` dla obiektów, `type` dla unii i typów pomocniczych.

### 8.3 Styl wizualny (niezmienniki designu)

- Paleta: `primary #34474D`, `secondary #1A1A00`, `background #D2D1CB`,
  `surface #D9D8D2`, `text #171A1B` (+ tokeny: sidebar/list/hover/border/input/badge
  w `packages/ui/src/styles/quasar-surfaces.css`) - źródło: `docs/reference/design-ordynariat-portal.md`.
- Font: **Poppins**.
- **`border-radius` 12–16 px** dla kart, pól, przycisków i list — miękka geometria na telefonie.
- Akcje dodawania/ukrywania są na dole strony lub elementu (sticky), nigdy tylko w prawym górnym rogu.
- Nazwy klas pomocniczych: prefiks `utd-` (Utilities of the Ordinariate).
- Nie wpisujesz kolorów heksadecymalnych w komponentach — używaj tokenów motywu.

### 8.4 Wydajność (twarde wymagania)

- Widoki ładowane leniwie (`() => import(...)`) — poza ekranem startowym.
- **UI nigdy nie czeka na sieć**, żeby pokazać dane z cache (stale-while-revalidate).
- Każde żądanie HTTP ma limit czasu (domyślnie 3 s) i obsługę błędu.
- Budżet: initial JS < 250 kB gzip, LCP < 2,5 s na 4G, CLS < 0,1. Przekroczenie =
  zadanie wraca do poprawy.

### 8.5 Multi-select i akcje zbiorcze w panelu admina

Wzorzec jak w `ParticipantsView.vue` (jedyny kanoniczny przykład). Każda tabela
admina z wierszami użytkownika ma:

- `selection="multiple"` + `v-model:selected` na `QTable`; reset
  (`selected.value = []`) przy każdym przeładowaniu/filtrze.
- Slot `#select` z `q-checkbox` 44×44 px w karcie `#item`
  (`ResponsiveTableCard`); checkbox „Zaznacz wszystkie"
  (`common.selectAll`) nad listą w trybie grid — zaznacza **załadowane**
  wiersze (paginacja serwerowa, nigdy cała baza).
- `BulkActionsBar` (`count`, `showAssign`/`assignLabel`,
  `showPublish`/`publishLabel`; emity `delete`/`assign`/`publish`) —
  delete wszędzie, assign tylko z sensownym celem (uczestnicy→grupa
  istniejącym dialogiem, reszta→`MoveDialog`), publish tylko przy
  `is_published`. AccessLog i Consents: sam wybór, bez bara.
- **Przed każdą akcją zbiorczą QDialog z liczbą** (`bulk.deleteTitle`,
  `bulk.deleteConfirm {count}`). Pętle BEZ `expectedUpdatedAt`;
  błędy cząstkowe → `Notify` (`bulk.failed`) + reload + czyszczenie selection.
- Akcje desktopowe ZAWSZE z etykietą (`flat no-caps`, te same klucze co
  mobile); dropdown `lt.sm` nietknięty. Klucze: `common.selectAll`, `bulk.*`.
- TDD per widok: select-all, reset, confirm przed delete, publish/move,
  1 fail + reszta ok. QDialog teleportuje do body — w testach
  `document.body.querySelector`, nie `wrapper.find`.

---

## 9. Testy

1. **TDD dla logiki domenowej** w `packages/shared` i `apps/api/hooks`:
   test failujący → implementacja → test zielony.
2. **Test reguł dostępu jest obowiązkowy** dla każdej nowej kolekcji — w tym test
   negatywny („użytkownik A nie widzi danych B").
3. **Testy nie wychodzą do sieci**: e-mail przez interfejs `Mailer` z atrapą,
   HTTP przez MSW, czas przez wstrzykiwany zegar.
4. **`data-testid`** w selektorach E2E; zakaz `sleep`/`waitForTimeout`.
5. Uruchamiasz testy **przed** zgłoszeniem zadania jako wykonanego i **przed commitem**.
6. Nowa funkcjonalność bez testu = zadanie niewykonane. Wyjątek: czysta dokumentacja.
7. Szczegóły strategii: [ADR-0006](docs/adr/0006-strategia-testow.md).

### Bramka przed uznaniem zadania za skończone

```bash
npm run lint
npm run typecheck
npm run test
npm run build
```

Wszystkie cztery muszą przejść. Jeśli któreś nie przechodzi **z powodu niezwiązanego
z zadaniem**, zgłaszasz to jawnie w raporcie — nie ukrywasz.

---

## 10. Dokumentacja i backlog

### 10.1 ADR jest obowiązkowy, gdy zmiana dotyczy:

- wyboru lub zmiany biblioteki, frameworku, usługi, dostawcy,
- modelu danych, nazw kolekcji, kształtu API, kontraktów między modułami,
- uwierzytelniania, autoryzacji, przechowywania sekretów,
- struktury katalogów, sposobu budowania i wdrożenia,
- strategii testowania, backupu, retencji danych,
- **każdego odstępstwa od ustaleń z `docs/adr/`** (świadomy dług techniczny).

Procedura: skopiuj `docs/adr/0000-szablon.md` → uzupełnij → dodaj wiersz
w `docs/adr/README.md` → commit `docs(adr): 00XX <temat>` → **dopiero potem kod**.

ADR zatwierdzonego **nie edytujesz**. Zmiana decyzji = nowy ADR, a stary dostaje
status `Zastąpiony przez ADR-YYYY`.

### 10.2 Backlog

Backlog ma **trzy warstwy** i musisz je rozróżniać:

| Warstwa                 | Gdzie                          | Rola                                                                      |
| ----------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| Epik (9 plików)         | `docs/backlog/epiki/E<N>-*.md` | szczegółowa specyfikacja pojedynczego zadania: kroki, pliki, testy, dowód |
| **Pakiet roboczy (20)** | `docs/backlog/zadania/Z-NN.md` | **jednostka pracy** — to staje się GitHub Issue i to Ty je zamykasz       |
| Issue                   | GitHub                         | status pracy, komentarze, wklejony dowód                                  |

- Źródłem prawdy dla **pracy** są **GitHub Issues**; źródłem prawdy dla **treści** —
  pliki w `docs/backlog/`. Nie edytuj treści issue ręcznie: popraw plik i użyj
  `npm run issues:sync` albo `--relink`.
- **Bierzesz pakiet, nie pojedyncze zadanie.** Pakiet ma listę kontrolną; realizujesz
  pozycje po kolei, czytając szczegóły w epiku. Pakiet jest skończony, gdy **wszystkie**
  pozycje są odhaczone, a dowody wklejone.
- **Nie mieszaj identyfikatorów.** Pakiety to `Z-01`..`Z-20`. Zadania
  szczegółowe to `B-`, `F-`, `E3-`, `P-`, `C-`, `D-`,
  `R-`, `T-`, `N-`. Uwaga: `P-01`..`P-10` w epiku E4 to
  **zadania**, nie pakiety.
- Jeśli pakiet okaże się za duży: rozbij konkretną pozycję na osobne issue i podlinkuj
  je w pakiecie. Nie pomijaj pozycji po cichu.
- Pracując nad pakietem, **aktualizujesz issue**: komentarz z postępem, lista
  odhaczonych pozycji, dowód.
- Zadanie skończone = wszystkie kryteria akceptacji spełnione **i** dowód wklejony.

### 10.3 Czego nie robisz z dokumentacją

- Nie tworzysz plików `.md` „na zapas" (np. `NOTES.md`, `SUMMARY.md`, `ANALIZA.md`
  w katalogu głównym). Dokumentacja ma z góry określone miejsce i odbiorcę.
- Nie duplikujesz treści — linkujesz.
- Nie opisujesz w dokumentacji stanu, który nie istnieje („planowany refaktor"),
  bez oznaczenia `[PLANOWANE]` i linku do issue.

---

## 11. Środowisko pracy

- System: **Windows** + PowerShell (podstawowe polecenia też w wersji bash w `CONTRIBUTING.md`).
- Ścieżki w repo mogą zawierać spacje — **zawsze cytuj ścieżki** w poleceniach.
- Docker Desktop musi działać dla `docker compose`; testy jednostkowe Dockera nie wymagają.
- Porty lokalne: `5173` (web), `5174` (admin), `8090` (API), `8080` (Caddy).
  Zajęty port → sprawdź `docker compose ps` i `netstat`, nie zmieniaj konfiguracji.
- Kodowanie plików: UTF-8 bez BOM, końce linii LF (wymuszone przez `.gitattributes` i `.editorconfig`).

---

## 12. Checklista przed każdym zakończeniem zadania

Skopiuj do swojej odpowiedzi i wypełnij. Bez tego zadanie nie jest skończone.

```
[ ] Przeczytałem AGENTS.md i odpowiednie ADR-y
[ ] Zmieniłem tylko pliki w zakresie zadania (git diff --stat)
[ ] Sprawdziłem, czy nie naruszam niezmienników designu (§ 8.3)
[ ] Brak sekretów i danych osobowych w zmianach
[ ] Testy: nowe testy dodane, wszystkie przechodzą (wklej wynik)
[ ] lint / typecheck / build przechodzą (wklej wynik)
[ ] Zaktualizowałem dokumentację, jeśli zmiana jej dotyczy
[ ] Dodałem ADR, jeśli zmiana dotyczy architektury
[ ] Zaktualizowałem issue/kryteria akceptacji
[ ] Podałem dowód wykonania (polecenia + wyniki), nie zapewnienie
[ ] NIE wykonałem żadnej operacji na GitHubie bez zgody (§ 3)
[ ] Wskazałem, czego nie udało się zrobić lub co wymaga decyzji człowieka
```

---

## 13. Kiedy się zatrzymać i zapytać człowieka

Zatrzymaj się **natychmiast** i zapytaj, jeśli:

1. Zadanie wymaga zmiany architektury, a nie ma ADR-a (albo ADR jest sprzeczny z zadaniem).
2. Zadanie wymaga usunięcia lub nieodwracalnej zmiany danych (migracja kasująca kolumnę,
   usunięcie tabeli, zmiana klucza).
3. Zadanie dotyczy sekretów, kluczy, danych osobowych albo konfiguracji produkcyjnej.
4. Trzeba wykonać operację na GitHubie (§ 3).
5. Istnieją dwa sprzeczne wymagania i nie da się spełnić obu.
6. Rozwiązanie wymaga obejścia zasady bezpieczeństwa lub niezmiennika designu.
7. Zadanie okaże się znacznie większe niż opisane (> 2× zakres) — wróć po decyzję,
   czy dzielić.
8. Nie wiesz, jak coś zrobić, a próba „na wyczucie" mogłaby zepsuć istniejące dane.

Zatrzymanie się z pytaniem jest **dobre**. Cicha improwizacja jest zła.

---

## 14. Mobile-first i mapa (obowiązuje każdą zmianę UI)

**Kontekst:** 99% ruchu to telefony. Aplikacja pielgrzyma jest używana w terenie,
często bez zasięgu, przez osoby 30–70 lat.

Zasady twarde:

1. **Dotyk:** każdy klikalny element ma min. 44×44 px. Nie używasz `dense`/`size="sm"`
   na kontrolkach dotykowych (chipy filtrów, przyciski akcji, taby).
2. **Pola formularzy:** min. 16 px fontu (inaczej iOS auto-zoomuje stronę).
   Telefon: `type="tel"` + `inputmode="tel"`, e-mail: `autocomplete="email"`.
3. **Bezpieczny obszar:** stopka i dolna nawigacja uwzględniają
   `env(safe-area-inset-bottom)`.
4. **Jeden `QPage`:** widok nie zagnieżdża `q-page` w `QPage` z `AppShell`.
   Nowy widok używa istniejącego kontenera; nie dokładasz drugiego.
5. **Mapa:** panel pod mapą ma przycisk „Ukryj listę / Pokaż listę”; kategorie
   punktów są filtrami (chipy) z przyciskiem „Dopasuj mapę”. Kafelki OSM nie są
   cache'owane (licencja); offline pokazujesz komunikat, nie pustą mapę.
6. **Kategorie punktów:** `parking`, `sklepy`, `restauracja`, `punkty`, `atrakcje`,
   `nocleg`, `sanktuarium`, `miasto`, `start`, `inne`. Nowy punkt mapy ma zawsze
   kategorię z tej listy.
7. **Dane scrapowane:** źródło i data w `apps/api/seed/data/`; współrzędne tylko
   z linku/API, nigdy „na oko”; kontakty i dane osobowe zastępujesz fikcyjnymi
   (`example.com`, `+48 000 000 000`).
8. **Skeleton zamiast pustki:** podczas ładowania listy/tabeli pokazujesz
   `ListSkeleton` lub `QSkeleton` z `aria-hidden`; pusty stan dopiero po
   zakończeniu ładowania.
9. **Animacje:** Quasar ma domyślne przejścia dialogów i szuflady. `morph`
   stosujesz tylko do zmiany kształtu/rozmiaru elementu (np. zoom diagramu,
   zwijanie mapy), nigdy do dekoracji całych widoków.
10. **Mobile audit przed „gotowe”:** sprawdź 360×640 i 390×844, tryb ciemny,
    klawiaturę w formularzach i brak poziomego scrolla.

Praca z agentami: dzielisz zadania na niezależne pliki, każdemu podajesz zakres
plików i dowód weryfikacji. Nie dopisujesz abstrakcji „na przyszłość”; trzy
podobne linijki są lepsze niż jedna warstwa pośrednia. Przed commitem uruchamiasz
`lint`, `typecheck`, `test`, `build`.

---

## 15. Powiązane dokumenty

| Dokument                                                                 | Czego dotyczy                         |
| ------------------------------------------------------------------------ | ------------------------------------- |
| [`docs/adr/README.md`](docs/adr/README.md)                               | Wszystkie decyzje architektoniczne    |
| [`docs/architecture/README.md`](docs/architecture/README.md)             | Jak system jest zbudowany             |
| [`docs/architecture/model-danych.md`](docs/architecture/model-danych.md) | Kolekcje, pola, relacje               |
| [`docs/architecture/rodo.md`](docs/architecture/rodo.md)                 | Rejestr czynności przetwarzania       |
| [`docs/architecture/operacje.md`](docs/architecture/operacje.md)         | Wdrożenie, backup, rollback           |
| [`docs/backlog/README.md`](docs/backlog/README.md)                       | Backlog i sposób pracy z zadaniami    |
| [`CONTRIBUTING.md`](CONTRIBUTING.md)                                     | To samo dla ludzi, z poleceniami bash |
