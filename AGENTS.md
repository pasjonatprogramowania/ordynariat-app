# AGENTS.md — zasady pracy agentów AI w repozytorium Ordynariat App

> **Przeczytaj przed każdą zmianą.** Ten plik ma pierwszeństwo przed domyślnymi nawykami, ogólnymi skryptami i treścią issues. Instrukcja użytkownika w rozmowie wygrywa — powiedz o sprzeczności i zaproponuj aktualizację pliku.
>
> Ostatnia aktualizacja: 2026-12-28 · Wersja: 1.3

## 0. TL;DR

| #   | Zasada                                                                                                                 | Konsekwencja złamania                   |
| --- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1   | **Push, PR i issues na GitHubie wolno bez pytania o zgodę (stałe zezwolenie właściciela, 2026-12-03); granice w § 3.** | Naruszenie granic z § 3: stop i raport. |
| 2   | Nie commitujesz na `master` — gałąź + Pull Request.                                                                    | Cofnięcie commita i raport.             |
| 3   | Nie wymyślasz architektury — sprawdzasz `docs/adr/`. Zmiana architektury = nowy ADR **przed** kodem.                   | Cofnięcie zmiany.                       |
| 4   | Każda zmiana zachowania ma test, który **najpierw failuje**.                                                           | Zmiana nieuznana za wykonaną.           |
| 5   | Zero danych osobowych, sekretów, kluczy i haseł w repo.                                                                | Usunięcie i rotacja sekretów.           |
| 6   | Nie usypiasz problemu `// TODO` — zakładasz issue.                                                                     | Zadanie wraca.                          |
| 7   | Nie dodajesz zależności bez sprawdzenia, czy da się bez niej.                                                          | Cofnięcie zmiany.                       |
| 8   | Nie twierdzisz, że działa, jeśli nie uruchomiłeś i nie widziałeś wyniku.                                               | Raport nieważny.                        |

## 1. Projekt

**Ordynariat App** — system organizacji pielgrzymek Ordynariatu Polowego WP.

| Część                | Katalog      | Kto używa   | Co robi                                                    |
| -------------------- | ------------ | ----------- | ---------------------------------------------------------- |
| API + baza           | `apps/api`   | —           | PocketBase: dane, OTP, reguły dostępu, migracje            |
| Aplikacja pielgrzyma | `apps/web`   | pielgrzym   | plan, modlitwy, śpiewnik, mapa, zapis, konto               |
| Panel organizatora   | `apps/admin` | organizator | tabele, edycja treści, uczestnicy, przełącznik pielgrzymek |

Kontekst, którego nie wolno zgubić:

- Użytkownicy: osoby nietechniczne, 30–70 lat, na telefonie. Czytelny UI, duże pola dotykowe, jasne błędy.
- Użycie w terenie, bez zasięgu — offline-first nie jest opcją.
- Wiele pielgrzymek równocześnie — kontekst pielgrzymki widoczny zawsze, żeby nikt nie edytował danych niewłaściwej.
- Logowanie: **kod OTP na e-mail**. Brak haseł, resetu hasła i rejestracji z hasłem. Nie „poprawiaj" tego hasłem.

## 2. Zasady nadrzędne

### 2.1 Minimalna zmiana

- Zmieniasz tylko to, co konieczne do zadania.
- Zakaz „przy okazji": reformatowania plików, przenoszenia kodu, zmian nazw, aktualizacji niezwiązanych zależności, abstrakcji „na przyszłość".
- Inny problem → zgłoś (issue lub odpowiedź), osobne zadanie i PR.
- **YAGNI.** Trzy podobne linijki lepsze niż abstrakcja użyta trzy razy.

### 2.2 Czytasz, zanim piszesz

Przed pierwszą zmianą w nieznanym obszarze:

1. `docs/adr/` — czy decyzja zapadła? (0001–0010 dotyczą prawie każdego zadania.)
2. `docs/architecture/README.md` — jak system jest zbudowany.
3. Kod, który zmieniasz — w całości, z testami.
4. `docs/backlog/` — istniejące zadanie i kryteria akceptacji.

Nie zgadujesz nazw kolekcji, pól, ścieżek, endpointów — sprawdzasz w `apps/api/migrations/` i `packages/api-client/`.

### 2.3 Dowód zamiast zapewnienia

Zadanie skończone = widać wynik polecenia. W raporcie: dokładne polecenia, fragment wyjścia (nie parafraza), lista zmienionych plików z opisem. Zakazane: „powinno działać", „prawdopodobnie przechodzi", „testy powinny być zielone", „zaimplementowano zgodnie z wymaganiami" bez dowodu.

### 2.4 Nie usypiasz problemów

- `// TODO: dokończyć` bez numeru issue = błąd w przeglądzie.
- Dozwolone odroczenie: `// ponytail: <co> — <dlaczego> — issue #123`.
- Świadomy dług: ADR (konsekwencja negatywna) albo issue z etykietą `dlug-techniczny`.

### 2.5 Język

- Kod, nazwy zmiennych/funkcji/typów/plików: **angielski**.
- Komentarze, dokumentacja, issues, opis commitów, UI: **polski**.
- Komunikaty commitów: Conventional Commits po angielsku (`feat(auth): add OTP resend cooldown`).

## 3. Operacje na GitHubie — stałe zezwolenie i granice

### 3.1 Stałe zezwolenie

Od 2026-12-03 właściciel repozytorium udzielił agentom **stałej zgody** na zapisywanie do zdalnego repo bez pytania o zgodę w rozmowie: `git push` (w tym nowej gałęzi z `-u`), `gh pr create|edit|ready`, komentarze w PR/issue, `gh issue create|edit`, poprawki wypychane na własny PR (w tym z Auto-fix). Agent nie musi pokazywać bloku z prośbą o zgodę; w raporcie podaje, co wypchnął (gałąź, commity, link do PR) i wynik testów.

### 3.2 Granice — nadal wymagają pytania

Zgoda z § 3.1 **nie obejmuje**:

- `git push --force`, `--force-with-lease`, przepisywania historii, usuwania gałęzi lub tagów na zdalnym repo;
- pushu na `master` (tylko gałąź + PR, § 4.1) oraz `gh pr merge` i włączania auto-merge;
- zmian ustawień repo: ochrona gałęzi, sekrety i zmienne Actions, współpracownicy, `gh repo edit`, `git remote add|remove|set-url`;
- publikacji paczek i obrazów: `npm publish`, `docker push`, tagi wydań;
- zamykania cudzych issues i PR-ów oraz edycji cudzych komentarzy;
- przywracania Cordovy i buildu Androida (§ 4.3).

### 3.3 Zawsze obowiązuje, mimo stałej zgody

1. **Sekret w historii: nie pushuj.** Stop, informacja, rotacja, `git filter-repo`. Sekret w historii jest spalony.
2. **Repo publiczne + dane osobowe: nie pushuj.** Przed pushem commit musi przejść skan PII (hook pre-commit) i bramkę z § 9.
3. **Opis commita, PR i issue nie zawiera sekretów, danych osobowych ani szczegółów luki bezpieczeństwa**, której poprawka nie jest jeszcze wdrożona, jeśli repo jest publiczne — wtedy opisz poprawkę neutralnie.
4. Ktoś wypchnął na twoją gałąź: `git fetch` + merge/rebase lokalny, **nigdy `--force`**.
5. Przed pushem: `git status`, `git diff --staged`, tylko pliki z zakresu zadania (§ 2.1, § 4.2).

### 3.4 Bez zgody możesz też

Lokalne gałęzie i commity, testy/lint/build/`docker compose up`, odczyt zdalnego repo (`git fetch`, `gh repo view`, `git log origin/master`), pliki `docs/backlog/**/*.md`.

### 3.5 Sytuacje szczególne

- Operacja nieodwracalna (force push, usunięcie gałęzi, przepisanie historii): zawsze potwierdzenie z konsekwencjami, nawet przy stałym zezwoleniu.
- Narzędzie lub środowisko blokuje operację (reguły uprawnień, klasyfikator): nie obchodź blokady; zgłoś właścicielowi, jaką regułę dodać.

## 4. Git

### 4.1 Gałęzie

`<typ>/<krótki-opis-kebab-case>`: `feat/otp-email-login`, `fix/pwa-manifest-base-path`, `docs/adr-0011-…`, `chore/ci-cache-npm`, `refactor/split-api-client`. Od aktualnego `master`; jedna gałąź = jedno zadanie; `master` tylko przez PR.

### 4.2 Commity

```
<typ>(<zakres>): <opis rozkazująco, po angielsku>

[ciało: co i dlaczego, po polsku]
[stopki: Closes #123, Refs #456, BREAKING CHANGE: ...]
```

Typy: `feat fix docs style refactor perf test build ci chore revert`. Zakresy: `api web admin ui shared api-client infra ci docs adr deps e2e`. Zasady: jeden commit = jedna logiczna zmiana (poprawki po review = `--amend` albo osobny commit z opisem); zawsze zielony build (`lint`, `typecheck`, `test`); nie commitujesz plików generowanych, `node_modules`, `dist`, `pb_data`, `.env`; `git add .` tylko po `git status` i `git diff --staged`; plik binarny > 1 MB wymaga zgody.

### 4.3 Cordova / Android

Aplikacja Android (Cordova) jest usunięta (ADR-0112, ADR-0147). Nie przywracasz `src-cordova/`, pluginów ani budowania APK bez wyraźnej zgody właściciela i nowego ADR. Stary kod: historia Gita i gałąź `feat/android-cordova`.

### 4.4 Wydania aplikacji nadawcy (`apps/broadcaster-desktop`)

Po każdym merge do `master`, który zmienia `apps/broadcaster-desktop/**`, tor w `apps/broadcaster` (`src`, `data`, `Cargo.toml`), wbudowane intro `infra/icecast/msza-intro.mp3` albo workflow wydania i jego skrypty, GitHub Actions buduje instalatory dla Windows, Linux i macOS i publikuje je jako **prerelease** w GitHub Releases (tag `broadcaster-desktop-v<wersja>-build.<run_number>`). macOS i Windows są bez podpisu — użytkownik potwierdza uruchomienie („Open Anyway” / „Uruchom mimo to”). Wydania nie tworzy się ręcznie; wersję w `tauri.conf.json` podnosi się świadomie osobnym commitem.

## 5. Bezpieczeństwo i dane

| Zakaz                                                               | Dlaczego                                           |
| ------------------------------------------------------------------- | -------------------------------------------------- |
| Sekrety, klucze, hasła, tokeny w kodzie/repo                        | Wyciek nieodwracalny po commicie                   |
| Rzeczywiste dane osobowe w seedach, testach, zrzutach, dokumentacji | RODO; repo współdzielone i kopiowane do CI         |
| Pełne e-maile w logach                                              | Maskuj `j***@example.com`                          |
| Kody OTP w logach/API/telemetrii                                    | Jednorazowy sekret równy hasłu                     |
| `console.log` z danymi użytkownika na produkcji                     | Trafia do logów przeglądarki i monitoringu         |
| Wyłączanie reguł dostępu „na czas testów"                           | Test wymagający wyłączenia bezpieczeństwa jest zły |
| `v-html` na treści użytkownika                                      | XSS                                                |
| Zewnętrzne API bez zgody (telemetria)                               | RODO i zaufanie                                    |

Dane testowe: fikcyjne, domeny `example.com`/`example.org`, nazwiska oczywiście przykładowe. Szczegóły: ADR-0010.

## 6. Struktura repo

```
apps/api/            PocketBase: migrations/, hooks/, seed/
apps/web/            SPA pielgrzyma: src/{components,views,stores,router,features,locales}
apps/admin/          SPA organizatora (jak web)
packages/shared/     typy, zod, stałe, locale — ZERO zależności od Vue
packages/api-client/ klient PocketBase + typowane repozytoria
packages/ui/         motyw Quasara + komponenty wspólne
infra/docker/ infra/caddy/ infra/scripts/    compose, Dockerfile, Caddyfile, backup/restore/smoke
docs/adr/ docs/architecture/ docs/backlog/  decyzje, opis systemu, zadania i epiki
docs/recon/ docs/reference/  materiał historyczny/referencyjny — tylko czytać
scripts/ tests/e2e/ tests/integration/      walidacje, Playwright, testy PocketBase
```

Nie umieszczasz: logiki biznesowej w komponencie Vue (→ `packages/shared`/store), `fetch`/`pb.collection` w komponencie (→ `packages/api-client`), stałych konfiguracyjnych w kodzie (→ `.env` + `import.meta.env`), komponentu w `apps/web`, jeśli użyje go admin (→ `packages/ui`), zmian schematu klikaniem w panelu (→ migracja), nowych plików w katalogu głównym bez uzasadnienia.

## 7. Stack i zależności

| Element    | Wersja/decyzja                                               | ADR  |
| ---------- | ------------------------------------------------------------ | ---- |
| Node.js    | `>=22` LTS, `.nvmrc` 22                                      | —    |
| Pakiety    | `npm` workspaces (nie pnpm/yarn)                             | 0001 |
| Vue        | 3.5+, Composition API, `<script setup>`                      | —    |
| Quasar     | 2.x, `@quasar/vite-plugin`, styl tylko z Quasara             | 0015 |
| Vite       | 8.3+, `@vitejs/devtools`, `vite-plugin-vue-devtools@9` (dev) | 0020 |
| TypeScript | 6.x, `strict: true`                                          | —    |
| Pinia      | 4.x (setup stores)                                           | —    |
| Vue Router | 5.x, history mode                                            | 0007 |
| vue-i18n   | 11.x, `legacy: false`                                        | 0008 |
| PocketBase | 0.40.6 (`PB_VERSION`)                                        | 0002 |
| Testy      | Vitest, `@vue/test-utils`, MSW, Playwright                   | 0006 |
| PWA        | `vite-plugin-pwa` (Workbox)                                  | 0005 |
| CI/CD      | GitHub Actions + Docker Compose                              | 0009 |

Zawsze dokumentacja dla wersji z repo, nie najnowszej i nie z pamięci (Quasar 2 ≠ 1; PocketBase zmienia API między minorami).

Nowa zależność — odpowiedz w PR: (1) czy da się bez niej (własny kod < 50 linii, stdlib, funkcja przeglądarki)? (2) koszt: bundle, zależności przechodnie, licencja, aktywność? (3) kto utrzyma po porzuceniu? Zakazane: nieutrzymywane (> 2 lata bez wydania), niejasna licencja, pobieranie kodu z sieci w runtime, duplikowanie funkcji z repo.

## 8. Standardy kodu

### 8.1 Vue

`<script setup lang="ts">` + typowane `defineProps`/`defineEmits`; kolejność `<script setup>`, `<template>`, `<style>`; `PascalCase.vue` i `<PascalCase />`; kompozycje `useXxx.ts`; `<style>` domyślnie `scoped` (globalne tylko `assets/styles/`); zakaz `v-html` na treści użytkownika; `v-for` zawsze z unikalnym `:key` (nie indeksem); bez Options API; logika w komponencie tylko prezentacyjna.

### 8.2 TypeScript

`strict: true`; zakaz `any` (`unknown` + zawężenie); zakaz `as` do „naprawiania" typów — popraw typ źródłowy; typy domenowe tylko w `packages/shared/src/types/`; walidacja danych zewnętrznych przez **zod** (`JSON.parse` jest `unknown` do walidacji); `interface` dla obiektów, `type` dla unii.

### 8.3 Niezmienniki designu

Paleta: `primary #34474D`, `secondary #1A1A00`, `background #D2D1CB`, `surface #D9D8D2`, `text #171A1B` + tokeny (sidebar/list/hover/border/input/badge) w `packages/ui/src/styles/quasar-surfaces.css`; źródło `docs/reference/design-ordynariat-portal.md`. Font **Poppins**. `border-radius` 12–16 px. Akcje dodawania/ukrywania na dole (sticky), nie tylko w prawym górnym rogu. Klasy pomocnicze z prefiksem `utd-`. Zero heksów w komponentach — tylko tokeny. Wyjątek marki (#414, decyzja 2): para tło `#D2D1CB` / karta `#D9D8D2` (ΔL 2,7) to świadomy kontrast marki i wyjątek od reguły szarości ΔL ≥ 15.

### 8.4 Wydajność

Widoki leniwie (`() => import(...)`) poza ekranem startowym; UI nigdy nie czeka na sieć, pokazuje cache (stale-while-revalidate); każde HTTP ma timeout (domyślnie 3 s) i obsługę błędu; budżet: initial JS < 275 kB gzip (ADR-0094), LCP < 2,5 s na 4G, CLS < 0,1 — przekroczenie = zadanie wraca.

### 8.5 Multi-select w adminie

Wzorzec: `ParticipantsView.vue` (jedyny kanoniczny przykład). `selection="multiple"` + `v-model:selected` na `QTable`, reset przy każdym przeładowaniu/filtrze; slot `#select` z `q-checkbox` 44×44 w `#item` (`ResponsiveTableCard`); „Zaznacz wszystkie" (`common.selectAll`) nad listą w trybie grid, zaznacza **załadowane** wiersze (paginacja serwerowa); `BulkActionsBar` (`count`, `showAssign`/`assignLabel`, `showPublish`/`publishLabel`, emity `delete`/`assign`/`publish`) — delete wszędzie, assign tylko z celem, publish przy `is_published`; AccessLog i Consents bez bara. Przed akcją `QDialog` z liczbą (`bulk.deleteTitle`, `bulk.deleteConfirm {count}`); pętle bez `expectedUpdatedAt`; błędy cząstkowe → `Notify` (`bulk.failed`) + reload + czyszczenie selection. Akcje desktopowe z etykietą (`flat no-caps`, te same klucze co mobile); dropdown `lt.sm` nietknięty. TDD per widok: select-all, reset, confirm przed delete, publish/move, 1 fail + reszta ok; `QDialog` teleportuje do body — w testach `document.body.querySelector`.

## 9. Testy

1. TDD dla logiki domenowej w `packages/shared` i `apps/api/hooks`: failujący test → implementacja → zielony.
2. Test reguł dostępu obowiązkowy dla każdej nowej kolekcji, w tym negatywny („A nie widzi danych B").
3. Testy nie wychodzą do sieci: `Mailer` z atrapą, MSW, wstrzykiwany zegar.
4. `data-testid` w E2E; zakaz `sleep`/`waitForTimeout`.
5. Testy przed zgłoszeniem zadania i przed commitem.
6. Nowa funkcjonalność bez testu = niewykonana. Wyjątek: czysta dokumentacja.
7. Szczegóły: ADR-0006.

Bramka: `npm run lint` → `npm run typecheck` → `npm run test` → `npm run build`. Wszystkie cztery. Nieprzechodzące z powodów niezwiązanych — zgłoś jawnie.

## 10. Dokumentacja i backlog

### 10.1 ADR obowiązkowy

Zmiana biblioteki/frameworku/usługi/dostawcy, modelu danych, nazw kolekcji, API, kontraktów, uwierzytelniania/autoryzacji/sekretów, struktury katalogów, budowania/wdrożenia, testów/backupu/retencji, każde odstępstwo od `docs/adr/`. Procedura: `docs/adr/0000-szablon.md` → uzupełnij → wiersz w `docs/adr/README.md` → commit `docs(adr): 00XX <temat>` → **dopiero kod**. Zatwierdzonego ADR nie edytujesz — nowy ADR, stary status `Zastąpiony przez ADR-YYYY`.

### 10.2 Backlog

| Warstwa             | Gdzie                          | Rola                             |
| ------------------- | ------------------------------ | -------------------------------- |
| Epik (9)            | `docs/backlog/epiki/E<N>-*.md` | szczegółowa specyfikacja zadania |
| Pakiet roboczy (20) | `docs/backlog/zadania/Z-NN.md` | jednostka pracy = GitHub Issue   |
| Issue               | GitHub                         | status, komentarze, dowód        |

Źródło prawdy dla pracy: GitHub Issues; dla treści: pliki `docs/backlog/`. Nie edytuj issue ręcznie — popraw plik i `npm run issues:sync` (albo `--relink`). Bierzesz **pakiet**, nie pojedyncze zadanie; pakiet skończony, gdy wszystkie pozycje odhaczone z dowodami. Identyfikatory: pakiety `Z-01..Z-20`, zadania `B- F- E3- P- C- D- R- T- N-` (`P-01..P-10` w E4 to zadania). Za duży pakiet → rozbij pozycję na issue i podlinkuj. Postęp: komentarz w issue z odhaczonymi pozycjami i dowodem.

Etykiety wykonawcy na GitHub Issues (obowiązkowe dla każdego nowego i aktualizowanego zgłoszenia):

- `MANUAL` — testy ręczne i działania wymagające człowieka (telefon, mikrofon, GPU, płatne klucze API, sekrety/certyfikaty, zgody prawne, decyzja właściciela).
- `AGENT` — zadania, które może wykonać model AI (kod, testy automatyczne, ADR, CI, dokumentacja).

Gdy część kodowa zadania zostanie scalona, a w zgłoszeniu zostają już tylko ręczne testy lub pomiary człowieka, agent zdejmuje etykietę `AGENT` i ustawia `MANUAL`.

### 10.3 Dokumentacja

Nie tworzysz plików „na zapas" (`NOTES.md`, `SUMMARY.md`, `ANALIZA.md` w root). Nie duplikujesz — linkujesz. Nie opisujesz nieistniejącego stanu bez `[PLANOWANE]` i linku do issue.

## 11. Środowisko

Windows + PowerShell (bash w `CONTRIBUTING.md`); ścieżki mogą mieć spacje — cytuj; Docker Desktop dla `docker compose`; porty `5173` web, `5174` admin, `8090` API, `8080` Caddy (zajęty → `docker compose ps`/`netstat`, nie zmieniaj konfiguracji); UTF-8 bez BOM, LF (`.gitattributes`, `.editorconfig`).

## 12. Checklista przed zakończeniem

```
[ ] Przeczytałem AGENTS.md i odpowiednie ADR-y
[ ] Zmieniłem tylko pliki w zakresie zadania (git diff --stat)
[ ] Nie naruszam niezmienników designu (§ 8.3)
[ ] Brak sekretów i danych osobowych
[ ] Testy: nowe dodane, wszystkie przechodzą (wynik)
[ ] lint / typecheck / build przechodzą (wynik)
[ ] Dokumentacja zaktualizowana, jeśli dotyczy
[ ] ADR dodany, jeśli dotyczy architektury
[ ] Issue/kryteria akceptacji zaktualizowane
[ ] Dowód wykonania (polecenia + wyniki), nie zapewnienie
[ ] Operacje na GitHubie tylko w granicach § 3 (bez force push, bez pushu na master, bez merge)
[ ] Wskazałem, czego nie udało się zrobić / co wymaga decyzji
```

## 13. Zatrzymaj się i zapytaj, gdy

1. Potrzebny ADR, a go nie ma (albo jest sprzeczny z zadaniem).
2. Usunięcie/nieodwracalna zmiana danych (migracja kasująca kolumnę, tabelę, zmiana klucza).
3. Sekrety, klucze, dane osobowe, konfiguracja produkcyjna.
4. Operacja na GitHubie spoza stałego zezwolenia (§ 3.2).
5. Dwa sprzeczne wymagania.
6. Obejście zasady bezpieczeństwa lub niezmiennika designu.
7. Zadanie > 2× opisany zakres — decyzja, czy dzielić.
8. Nie wiesz, jak zrobić, a „na wyczucie" mogłoby zepsuć dane.

Zatrzymanie z pytaniem jest dobre; cicha improwizacja jest zła.

## 14. Mobile-first (każda zmiana UI)

99% ruchu to telefony; użycie w terenie bez zasięgu, osoby 30–70 lat.

1. Dotyk: każdy klikalny element min. 44×44 px; bez `dense`/`size="sm"` na kontrolkach dotykowych.
2. Pola: min. 16 px fontu (iOS zoom); telefon `type="tel"` + `inputmode="tel"`, e-mail `autocomplete="email"`.
3. Bezpieczny obszar: stopka i dolna nawigacja z `env(safe-area-inset-bottom)`.
4. Jeden `QPage`: brak `q-page` w `QPage` z `AppShell`.
5. Mapa: panel z „Ukryj listę / Pokaż listę"; kategorie jako chipy + „Dopasuj mapę"; kafelki OSM bez cache (licencja); offline = komunikat, nie pusta mapa.
6. Kategorie punktów: `parking`, `sklepy`, `restauracja`, `punkty`, `atrakcje`, `nocleg`, `sanktuarium`, `miasto`, `start`, `inne`.
7. Dane scrapowane: źródło i data w `apps/api/seed/data/`; współrzędne tylko z linku/API; kontakty fikcyjne.
8. Skeleton zamiast pustki (`ListSkeleton`/`QSkeleton`, `aria-hidden`); pusty stan po zakończeniu ładowania.
9. Animacje: domyślne Quasara; `morph` tylko przy zmianie kształtu/rozmiaru, nie do dekoracji widoków. Uzupełniająco `motion-v` wg ADR-0113 i decyzji z #367: presety 150–300 ms w `packages/ui/src/motion.ts`, globalny `MotionConfig reducedMotion="user"`, tylko `transform`/`opacity`, akcje naciśnięć/wskaźnika, stagger na pierwszym wejściu; bez nadpisywania animacji Quasara (`q-dialog`, `q-drawer`, `q-menu`, `q-notify`); `motion-v` tylko w leniwych chunkach (initial JS < 250 kB).
10. Mobile audit przed „gotowe": 360×640 i 390×844, tryb ciemny, klawiatura w formularzach, brak poziomego scrolla.

Praca z agentami: dziel na niezależne pliki, każdemu podaj zakres plików i dowód; bez abstrakcji „na przyszłość"; przed commitem `lint`, `typecheck`, `test`, `build`.

## 15. Powiązane dokumenty

| Dokument                            | Czego dotyczy                     |
| ----------------------------------- | --------------------------------- |
| `docs/adr/README.md`                | Decyzje architektoniczne          |
| `docs/architecture/README.md`       | Budowa systemu                    |
| `docs/architecture/model-danych.md` | Kolekcje, pola, relacje           |
| `docs/architecture/rodo.md`         | Rejestr czynności przetwarzania   |
| `docs/architecture/operacje.md`     | Wdrożenie, backup, rollback       |
| `docs/backlog/README.md`            | Backlog i praca z zadaniami       |
| `CONTRIBUTING.md`                   | To samo dla ludzi, polecenia bash |
