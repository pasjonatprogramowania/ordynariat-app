# ADR-0057: Progresywne renderowanie list panelu organizatora z `@vueuse/core`

- **Status:** Zatwierdzony
- **Data:** 2026-12-03
- **Decydenci:** zespół produktu i architektury (issue #337, 2026-12)
- **Dotyczy:** `apps/admin/package.json`, `apps/admin/src/composables/useProgressiveList.ts`, `apps/admin/src/views/{ParticipantsView,SongsView,PrayersView,PlanAdminView,MapPointsView,DocumentsView,NewsView}.vue`

## Kontekst

Duże pielgrzymki zawierają setki pieśni, modlitw, punktów mapy, wydarzeń planu, ogłoszeń, dokumentów oraz uczestników. Renderowanie całej załadowanej listy naraz (zarówno w trybie edycji, jak i w nowym globalnym trybie podglądu z issue #337) wydłuża czas pierwszej interakcji na urządzeniach mobilnych organizatorów (30–70 lat, starsze telefony). Potrzebujemy lekkiego, reaktywnego mechanizmu progresywnego ujawniania załadowanych elementów (porcje po 20 rekordów, `rootMargin: '200px 0px'`, stała wysokość szkieletu dla `CLS < 0.1`), który:

- nie zmienia paginacji serwerowej ani `perPage` w widokach tabelarycznych,
- zachowuje kanoniczną semantykę multi-selectu (`AGENTS.md § 8.5`: „Zaznacz wszystkie” zaznacza cały załadowany zbiór, nie tylko ujawnioną porcję),
- działa deterministycznie w środowiskach bez `IntersectionObserver` (testy jednostkowe `happy-dom`),
- mieści się w budżecie `initial JS < 250 kB` gzip (`AGENTS.md § 8.4`, pomiar `scripts/check-bundle-size.mjs`).

## Decyzja

Przyjmujemy `@vueuse/core` jako zależność w `apps/admin/package.json` i korzystamy z funkcji `useElementVisibility` (import nazwany ESM dla pełnego tree-shakingu) w nowym composable `apps/admin/src/composables/useProgressiveList.ts`.

Kontrakt:

1. `useProgressiveList(items, { initial = 20, step = 20, rootMargin = '200px 0px' })` zwraca `visibleItems`, `sentinelRef`, `hasMore`, `showMore()`, `reset()`.
2. Importujemy wyłącznie `useElementVisibility` z `@vueuse/core` — bez globalnych pluginów i bez re-eksportu całej biblioteki.
3. Gdy w środowisku brak `IntersectionObserver` (np. `happy-dom`), composable ujawnia od razu wszystkie elementy, nie blokując testów jednostkowych.
4. `selected` w widokach z multi-selectem zawsze operuje na pełnym załadowanym zbiorze `items`, nigdy na `visibleItems`.

## Konsekwencje

### Pozytywne

- Sprawdzona obsługa cyklu życia (`onScopeDispose`, automatyczne odpinanie `IntersectionObserver`), SSR-safe i reaktywny `rootMargin` bez ręcznego zarządzania instancjami obserwatora.
- Tree-shaking ESM ogranicza narzut do pojedynczej funkcji i jej drobnych pomocników (`@vueuse/shared`), zachowując budżet bundla admina.
- Licencja MIT, aktywne utrzymanie w oficjalnym ekosystemie Vue 3.5+.

### Negatywne / koszty

- Nowa zależność bezpośrednia w `apps/admin/package.json` (wymaga okresowych aktualizacji i audytu `npm audit`).
- Minimalny wzrost rozmiaru bundla względem ręcznie napisanego obserwatora — weryfikowany bramką `node scripts/check-bundle-size.mjs apps/admin/dist`.

### Neutralne

- Paginacja serwerowa (`ParticipantsView`, `DocumentsView`, `NewsView`, `AccessLogView`, `ConsentsView`) oraz interakcje mapy Leaflet w `MapPointsView` pozostają bez zmian.
- W razie przyszłego przekroczenia budżetu bundla lub porzucenia biblioteki composable `useProgressiveList.ts` stanowi pojedynczy punkt podmiany na natywny `IntersectionObserver` (~40 linii) bez zmian w widokach.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Własny wrapper na natywnym `IntersectionObserver` | Zero zależności, ale wymaga ręcznego pilnowania reaktywności `target`/`rootMargin`, czyszczenia w `onScopeDispose` i obsługi krawędzi przeglądarek; specyfikacja issue #337 wprost preferuje `useElementVisibility` z `@vueuse/core`. |
| `QVirtualScroll` z Quasara | Wirtualizuje DOM i wymaga stałej/przewidywalnej wysokości wierszy; koliduje z kartami responsywnymi, paginacją serwerową, dostępnością tabel i semantyką „Zaznacz wszystkie” (`AGENTS.md § 8.5`). |
| Wyłącznie CSS `content-visibility: auto` | Brak kontroli nad `rootMargin` i progiem ujawniania, słabsze wsparcie na elementach tabel (`<tr>`) i brak redukcji liczby instancji komponentów Vue tworzonych przy pierwszym renderze. |

## Powiązane

- Issues: #337
- Dokumentacja: `AGENTS.md` (§ 7, § 8.4, § 8.5, § 10.1)
