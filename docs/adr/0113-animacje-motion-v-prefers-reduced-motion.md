# ADR-0113: Animacje interfejsu z `motion-v` i respektowanie `prefers-reduced-motion`

- **Status:** Proponowany
- **Data:** 2026-12-21
- **Zweryfikowano z kodem:** 2026-12-21 (stan budżetu initial JS i pomiary `motion-v` z tego dnia)
- **Decydenci:** właściciel repozytorium (decyzja zapisana w #367)
- **Dotyczy:** #367, [ADR-0094](0094-budzet-initial-js-275-kb.md), [ADR-0020](0020-vite-8-vue-devtools-mcp.md), [ADR-0015](0015-quasar-zamiast-vuetify.md), `DESIGN.md`, `AGENTS.md` § 14.9

## Kontekst

Interfejs Ordynariat App nie ma spójnego języka ruchu: animacje są domyślnymi przejściami Quasara oraz kilkoma ręcznymi przejściami CSS (`AppShell.vue`, `MapView.vue`, `ChatPollCard.vue`, `ChatRoomPanel.vue`, `quasar-surfaces.css`). `DESIGN.md` ma jedną regułę: „Do respektować `prefers-reduced-motion`: zostaje informacja o zmianie stanu, znika animacja", ale nie definiuje czasów, krzywych ani zakresu użycia.

Zgłoszenie #367 wymaga:

- animacji wejścia i przejść dla aktywnej zakładki, podpowiedzi, filtrów, pustych stanów, kart i list (Ogłoszenia, Plan, Nagrania, Dysk),
- presji (`scale 0.97`) na kluczowych akcjach i kartach, hover tylko dla wskaźnika,
- pełnego poszanowania `prefers-reduced-motion` (globalny `MotionConfig reducedMotion="user"`: wyłączony ruch, zostaje zmiana przezroczystości),
- braku nadpisywania animacji Quasara (`q-dialog`, `q-drawer`, `q-menu`, `q-notify`),
- budżetów: initial JS < 250 kB gzip, LCP < 2,5 s, CLS < 0,1,
- E2E Playwright z `reducedMotion: 'reduce'` i bez `waitForTimeout`.

Ograniczenia techniczne zmierzone na `master` (2026-12-21, worktree `feat/367-animations-motion-v`):

- Start JS (do interaktywności) = **229,4 kB gzip** przy limicie 275 kB z ADR-0094; limit z #367 (initial JS < 250 kB) zostawia ok. 20 kB zapasu.
- Źródła startowe to `main.ts` → leniwy `bootstrap.ts` → `App.vue` / `AppShell.vue`. Widoki, `BottomNav.vue` i `NavDrawer.vue` są leniwymi chunkami.
- `motion-v` 2.15.0 (MIT, repozytorium `github.com/motiondivision/motion-vue`, ostatnia wersja 2026-12-20, 5 pakietów zależności po instalacji, w tym `@vueuse/core`) w niezależnym bundlu rolldown (minified, `vue` external):
  - pełny import `{ motion, AnimatePresence, MotionConfig }` — ok. 163,6 kB raw / **53,3 kB gzip**,
  - samo `MotionConfig` — 1,3 kB raw / **0,6 kB gzip**,
  - samo `AnimatePresence` — 5,7 kB raw / **2,5 kB gzip**,
  - `m + LazyMotion + domAnimation` — 35,9 kB gzip, `m + LazyMotion + domMax` — 53,4 kB gzip.
- W realnym buildzie Vite 8 dodanie wyłącznie `<MotionConfig reduced-motion="user">` w `App.vue` podniosło Start JS z 229,4 kB do **229,8 kB gzip** (+0,4 kB), a `motion` zaimportowany w leniwym `BottomNav.vue` trafił wyłącznie do leniwego chunku.
- Po pełnej implementacji (presety, `MotionConfig`, animacje w leniwych widokach) Start JS = **230,5 kB gzip** (+1,1 kB wobec 229,4 kB), nadal poniżej 250 kB z #367 i 275 kB z ADR-0094; `motion-v` nie wchodzi do Start JS.

## Decyzja

Przyjmujemy `motion-v` 2.15.0 (MIT) jako bibliotekę animacji interfejsu, wyłącznie uzupełniająco wobec domyślnych przejść Quasara i w zakresie opisanym w #367.

Zakres dozwolonego użycia:

1. **Presety** w `packages/ui/src/motion.ts` (eksport `@ordynariat/ui/motion`): czasy 150–300 ms (np. 150/200/300 ms), krzywe `ease-out` / `cubic-bezier` oraz warianty `fade`, `slide`, `stagger`, `press` (`scale: 0.97`) i `whileHover` (tylko dla wskaźnika). Animujemy wyłącznie `transform` i `opacity`; zmianę rozmiaru wyrażamy przez `layout`.
2. **Globalna konfiguracja**: `<MotionConfig reduced-motion="user">` w `apps/web/src/App.vue`. Przy włączonym `prefers-reduced-motion` ruch (`transform`/`layout`) jest wyłączony, a przejścia `opacity` pozostają jako informacja o zmianie stanu.
3. **Rozmieszczenie**: `MotionConfig` może być w grafie startowym (+0,4 kB gzip). Komponenty `motion.*`, `AnimatePresence` i `layoutId` importujemy **tylko w leniwych chunkach** (widoki, `BottomNav.vue`, `NavDrawer.vue`, komponenty ładowane asynchronicznie). Start JS musi pozostać < 250 kB gzip (oraz < 275 kB z ADR-0094).
4. **Zakres animacji** (pierwsze wejście listy — stagger; powroty bez ponownej animacji):
   - aktywna zakładka dolnej nawigacji — `layout`/`layoutId`,
   - `AnimatePresence` dla podpowiedzi, filtrów, pustych stanów i kart,
   - `variants` + stagger na pierwszym wejściu dla Ogłoszeń, Planu, Nagrań i Dysku,
   - `whilePress` (`scale: 0.97`) na kluczowych akcjach i kartach; `whileHover` tylko dla wskaźnika (pointer),
   - opcjonalnie `whileInView` z `once`.
5. **Czego nie robimy**: nie nadpisujemy animacji Quasara (`q-dialog`, `q-drawer`, `q-menu`, `q-notify`), nie animujemy właściwości układu poza `layout`, nie dodajemy animacji dekoracyjnych ani nieskończonych pętli.
6. **Testy**: jednostkowe testy presetów (czasy w 150–300 ms, `reducedMotion: 'user'`, wartości `scale 0.97`) oraz `playwright.config.ts` z `use.reducedMotion: 'reduce'`; testy E2E nie używają `waitForTimeout`. Bramka: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `node scripts/check-bundle-size.mjs apps/web/dist`.
7. **`AGENTS.md` § 14.9** zapisuje tę decyzję i zakres użycia `motion-v`.

## Konsekwencje

### Pozytywne

- Spójny język ruchu oparty na jednym zestawie presetów, łatwy do audytu i zmiany w jednym miejscu.
- Globalne `prefers-reduced-motion` bez powielania warunków w każdym komponencie; pozostaje informacja o zmianie stanu.
- Pełne drzewo `motion-v` poza startem: budżet initial JS rośnie tylko o ok. 0,4 kB gzip (229,8 kB), z zapasem do 250 kB.
- `motion-v` jest aktywnie utrzymywane (wydanie 2.15.0 z 2026-12-20, licencja MIT), więc ryzyko porzucenia jest niskie.

### Negatywne / koszty

- Nowa zależność runtime (+5 pakietów w lockfile, w tym `@vueuse/core`); w chunkach z `motion`/domMax dochodzi ok. 53 kB gzip (lub ok. 36 kB z `domAnimation`), co zwiększa rozmiar pobieranych leniwych widoków.
- Trzeba pilnować, żeby żaden komponent startowy nie zaimportował `motion`/`AnimatePresence`; chroni to bramka rozmiaru startu.
- `layout`/layoutId wymaga `domMax`; w widokach, gdzie wystarczy fade/slide, można użyć `m` + `LazyMotion` + `domAnimation` dla mniejszego chunku.
- Ryzyko regresji CLS/LCP przy animacjach pierwszego wejścia — mityguje ograniczenie animacji do `transform`/`opacity` i testy E2E z `reducedMotion`.

### Neutralne

- Animacje Quasara (`q-dialog`, `q-drawer`, `q-menu`, `q-notify`) pozostają bez zmian.
- `packages/ui` zyskuje eksport `./motion`; zależność `motion-v` jest w `packages/ui/package.json`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wbudowane `<Transition>` / `<TransitionGroup>` Vue + czysty CSS | Brak wspólnego API dla gestów (`whilePress`), stagger, `layoutId` i globalnego `MotionConfig`; wymaga ręcznego powielania stanów i czasu w CSS w każdym widoku. #367 wprost wskazuje `motion-v`. |
| Animacje wyłącznie CSS (bez biblioteki) | Zerowy koszt bundle, ale brak `layout`/`layoutId` dla aktywnej zakładki i `AnimatePresence` dla wyjść; nadal trzeba by budować własny mini-system presetów i reduced-motion. |
| Pełny import `motion` wszędzie (także start) | 53,3 kB gzip w grafie startowym przekracza limit initial JS < 250 kB i realizuje „animacje za każdą cenę" sprzecznie z ADR-0094. |
| `@vueuse/motion` | Inne API (dyrektywy `v-motion`), brak `AnimatePresence`/`layoutId` w wymaganym zakresie i słabsze wsparcie layout animations; wybór niezgodny z decyzją z #367. |
| GSAP | Licencja i model dystrybucji (funkcje wymagające pluginu), cięższy pakiet niż potrzebny; przeznaczony do złożonych timeline'ów, których UI opiekuńcze nie potrzebuje. |

## Powiązane

- Issues: #367
- Dokumentacja: `DESIGN.md`, `docs/adr/0094-budzet-initial-js-275-kb.md`, `docs/architecture/adr-current-state.md`
