# ADR-0001: Monorepo na npm workspaces

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** cała struktura repozytorium, `package.json`, `apps/*`, `packages/*`

## Kontekst

Repozytorium zawiera dziś jedną aplikację Vue (`pielgrzym-vue/`) z własnym `package.json`,
`package-lock.json` i `node_modules`. Docelowo system składa się z **co najmniej trzech
aplikacji** (SPA pielgrzyma, panel administratora, backend) oraz **współdzielonego kodu**
(typy domenowe, klient API, motyw i komponenty UI).

Bez wspólnej struktury pojawiają się znane problemy:

1. Trzy kopie tego samego typu `Pilgrimage` rozjeżdżające się przy każdej zmianie schema.
2. Trzy różne wersje Vue/Vuetify w trzech `node_modules` → niespójny wygląd i konflikty przy budowaniu.
3. Brak miejsca na infrastrukturę (compose, Caddy) i dokumentację decyzyjną.
4. Agent AI lub nowa osoba nie wie, gdzie coś dopisać — powstają pliki w losowych miejscach.

Ograniczenia: zespół jest mały, środowisko deweloperskie to Windows + Docker Desktop,
a całość ma działać na jednym serwerze przez `docker compose`. Nie ma potrzeby
wprowadzania ciężkiego narzędzia monolitycznego (Nx, Turborepo) — jego koszt
konfiguracji przewyższa dziś zysk.

## Decyzja

**Przyjmujemy monorepo oparte o natywne npm workspaces** (npm >= 10, Node >= 22),
z następującym podziałem:

```
apps/       aplikacje uruchamialne (api, web, admin) — mają własny Dockerfile lub build
packages/   biblioteki współdzielone (shared, api-client, ui) — nigdy nie uruchamiane samodzielnie
infra/      docker-compose, Caddy, skrypty operacyjne
docs/       adr, architecture, backlog, recon, migracja
legacy/     kod sprzed przebudowy, tylko do odczytu i migracji
scripts/    skrypty repo (generowanie issues, walidacje)
tests/      testy przekrojowe (E2E, integracyjne na compose)
```

Zasady wiążące:

1. `apps/*` mogą zależeć od `packages/*`. **`packages/*` nigdy nie zależą od `apps/*`.**
2. Paczka współdzielona nie może importować kodu z innej paczki po ścieżce względnej
   (`../../shared/src`) — wyłącznie przez nazwę pakietu (`@ordynariat/shared`).
3. Nazwy pakietów w przestrzeni `@ordynariat/*`, wszystkie `private: true` (nie publikujemy do npm).
4. Wersje zależności współdzielonych (Vue, Vuetify, TypeScript, Vitest) ustala się **raz**,
   w `package.json` w katalogu głównym i przez `overrides`. Aplikacja nie może
   „przypiąć sobie" innej wersji Vue.
5. Jeden `package-lock.json` w katalogu głównym. `node_modules` w aplikacjach nie istnieje.
6. Pakiety bez własnego kroku budowania eksportują źródła (TS/Vue) i są kompilowane
   przez Vite konsumenta — nie utrzymujemy osobnych pipeline'ów build dla paczek.
7. Każdy `apps/*` ma skrypty `dev`, `build`, `test`, `typecheck` — dzięki temu
   `npm run build --workspaces` działa bez wyjątków.

## Konsekwencje

### Pozytywne

- Jedna instalacja, jedna wersja każdej biblioteki, jeden lockfile → brak rozjazdów.
- Refaktoryzacja typu domenowego jest natychmiast widoczna w całym systemie (kompilator pokaże wszystkie użycia).
- `packages/ui` wymusza spójny wygląd obu frontendów bez kopiowania komponentów.
- Jasne miejsce dla infrastruktury i dokumentacji — koniec plików w korzeniu.
- Zero dodatkowych narzędzi: npm workspaces są wbudowane, nie wymagają nauki Nx-a.

### Negatywne / koszty

- `npm install` w korzeniu instaluje zależności wszystkich aplikacji (dłuższy pierwszy start,
  ~30-60 s). Mitygacja: `npm install -w @ordynariat/web` przy pracy nad jedną appką.
- Brak zdalnego cache'owania buildów — przy 3 aplikacjach to jeszcze nie boli; jeśli
  liczba aplikacji wzrośnie powyżej 5 lub build CI przekroczy 10 minut, wracamy do tematu
  Turborepo **nowym ADR-em**.
- npm workspaces nie mają natywnego grafu zadań — kolejność budowania wymuszamy skryptem,
  nie narzędziem.

### Neutralne

- `legacy/pielgrzym-vue` **nie jest** workspace'em (nie ma go w `workspaces`) — ma własny
  `node_modules` i działa niezależnie, dopóki migracja się nie zakończy.
- Repozytorium pozostaje prywatne; konfiguracja `private: true` i tak blokuje przypadkową publikację.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Trzy osobne repozytoria | Współdzielone typy i motyw trzeba by publikować jako paczki npm — overkill dla 3 aplikacji i jednego zespołu; PR zmieniający kontrakt API wymagałby 3 PR-ów. |
| pnpm workspaces | Technicznie lepszy (twarde linki, oszczędność dysku, ścisłe zależności), ale dodaje narzędzie do instalacji w CI, Dockerze i na maszynach deweloperów. Przy 3 aplikacjach zysk nie uzasadnia kosztu. **Warto wrócić, gdy dysk/czas instalacji zacznie boleć.** |
| Turborepo / Nx | Rozwiązują problem cache'owania i grafu zadań, którego dziś nie mamy. Konfiguracja i kolejna warstwa pojęciowa to koszt bez zysku na tym etapie. |
| Yarn Berry (PnP) | PnP psuje narzędzia oczekujące `node_modules` (PocketBase CLI, Playwright, niektóre pluginy Vite). Ryzyko nieproporcjonalne do zysku. |
| Monolit: wszystko w `apps/web` + backend obok | Panel administratora to osobna aplikacja z innym budżetem wydajności i innym rytmem wdrożeń; trzymanie go w tej samej appce oznaczałoby wysyłanie kodu admina każdemu pielgrzymowi. |

## Powiązane

- [ADR-0007](0007-routing-history-mode.md) — podział na dwa frontendy
- Issues: `S1` (szkielet repo), `K1` (szkielet api)
- Dokumentacja: [`docs/architecture/README.md`](../architecture/README.md)
