# ADR-0004: Vuetify jako biblioteka komponentów UI

- **Status:** Zastąpiony przez ADR-0015
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `apps/admin`, `packages/ui`

## Kontekst

Aplikacja pielgrzyma jest dziś zbudowana na **ręcznie pisanym CSS** (`src/style.css`,
~11 kB) i pięciu własnych komponentach. To wystarczyło dla prototypu, ale nie wystarczy
dla systemu, który musi dostarczyć:

- **panel administracyjny w stylu Airtable/NocoDB** — gęsta tabela danych z filtrowaniem,
  sortowaniem po stronie serwera, paginacją, edycją inline, zaznaczaniem wierszy,
  eksportem. Napisanie tego od zera to tygodnie pracy i źródło błędów w UX.
- **formularze zapisu na pielgrzymkę** z walidacją, polami warunkowymi, obsługą błędów serwera.
- **spójny system komponentów** dla dwóch aplikacji (pielgrzym + admin) bez kopiowania CSS.
- **responsywność i dostępność** (WCAG 2.1 AA) — na urządzeniach od 320 px do desktopu.
- **tryb ciemny** i skalowanie tekstu dla starszych użytkowników.

Właściciel produktu wskazał Vuetify lub Quasar i poprosił o rozstrzygnięcie. Baza kodu
pozostaje we **Vue 3** — to nie podlega negocjacji.

Ograniczenia: budowanie przez Vite, wdrożenie jako statyczne pliki w kontenerze,
brak SSR (aplikacja jest SPA/PWA), zespół zna Vue, nie zna Material Design od podszewki.

## Decyzja

**Przyjmujemy Vuetify 4** (`vuetify@^4`) jako bibliotekę komponentów dla obu frontendów,
z pluginem `vite-plugin-vuetify` w trybie `autoImport` (tree-shaking komponentów i stylów).

Konkretnie:

1. **Tryb ciemny i paleta:** motyw definiowany raz w `packages/ui/src/theme.ts`
   i współdzielony przez `apps/web` oraz `apps/admin`. Tokeny z `design.md`:
   `primary: #35444C`, `secondary: #1A1A00`, `background: #E6E6E6`, `surface: #FFFFFF`,
   `on-surface: #000000`, font `Poppins`.
2. **`border-radius: 0` globalnie — na poziomie SASS, nie przez `!important`.**
   To element tożsamości wizualnej Ordynariatu (instytucjonalny, ostry charakter).
   W Vuetify wszystkie promienie (`$rounded-sm/md/lg/xl`) wyliczają się z jednej zmiennej
   źródłowej `$border-radius-root` (domyślnie `4px`). Gasimy ją w pliku konfiguracji stylów:
   ```scss
   // packages/ui/src/styles/settings.scss
   @use 'vuetify/settings' with ($border-radius-root: 0px);
   ```
   wskazanym przez `vite-plugin-vuetify` (`styles: { configFile: ... }`).
   **Świadomie NIE używamy** globalnej reguły `border-radius: 0 !important` z prototypu
   (`legacy/pielgrzym-vue/src/style.css:16`) — to „młot" na cały DOM, który uniemożliwiłby
   późniejsze odstępstwo (np. okrągłe kropki palców w diagramie chwytu) i nadpisywał
   komponenty trzecich bibliotek. Jedna zmienna SASS daje ten sam efekt w sposób deklaratywny
   i odwracalny. Usunięcie reguły `!important` z prototypu jest warunkiem migracji.
3. **Tabela administracyjna:** `VDataTableServer` jako baza panelu (sortowanie, filtrowanie
   i paginacja po stronie API). Edycja: `VSlideGroup`/`VDialog` z formularzem albo
   edycja inline — decyzja w zadaniu `E-04`.
4. **`packages/ui`** eksportuje: motyw, komponenty domenowe (`ChordDiagram`,
   `PilgrimageSwitcher`, `ParticipantStatusChip`, `EmptyState`) i layouty
   (`AppShell`). Vuetify jest zależnością `peer` tej paczki — dokładnie jedna wersja w repo.
5. **Nowe komponenty piszemy w Vuetify.** Ręczny CSS dopuszczalny wyłącznie
   na poziomie „skórek" (klasy pomocnicze, animacje, nadpisania tokenów) —
   nie tworzymy trzeciego systemu komponentów obok Vuetify.
6. **`legacy/pielgrzym-vue` pozostaje nietknięty** do zakończenia migracji ekran po ekranie
   (zadania `F-*/E-*`). Migracja jest przyrostowa: każdy ekran przenoszony osobno,
   z testem porównawczym, bez „wielkiego przepisania".

## Konsekwencje

### Pozytywne

- `VDataTableServer` + `VForm` + `VDialog` dają panel administracyjny w **dniach, nie tygodniach**.
- Jeden system designu dla dwóch aplikacji → spójny wygląd bez pracy manualnej.
- Wbudowane: dostępność (role ARIA, nawigacja klawiaturą), responsywność, tryb ciemny,
  walidacja formularzy, snackbary, dialogi, skeletony, internacjonalizacja komponentów.
- Dojrzały ekosystem i dokumentacja — dla juniora to realna różnica w produktywności.
- Vuetify 4 wspiera Vue 3.5+ i jest rozwijane aktywnie (linia 3.x nadal wspierana).
- `autoImport` tree-shaking → nie wysyłamy do przeglądarki komponentów, których nie używamy.

### Negatywne / koszty

- **Koszt migracji:** 5 widoków + 4 komponenty do przepisania na komponenty Vuetify.
  Szacunek: 5–8 dni roboczych, rozłożone na osobne zadania. Kod legacy zostaje
  w repo jako referencja, więc nie ma ryzyka „wielkiego wybuchu".
- **Material Design jako domyślny język** — trzeba go świadomie „usharpić" (radius 0,
  Poppins, ograniczona paleta), inaczej aplikacja zacznie wyglądać generycznie.
  Mitygacja: motyw + test wizualny w CI (`D-0x`).
- **Rozmiar pakunku** większy niż ręczny CSS (Vuetify ~100 kB gzip przy tree-shakingu).
  Mitygacja: budżet wydajnościowy w CI (Lighthouse), lazy-loading widoków.
- Wersja 4.x jest nowsza niż 3.x, więc część poradników w internecie dotyczy 3.x.
  Mitygacja: w `AGENTS.md` wpisujemy wymóg sprawdzania dokumentacji dla wersji 4.

### Neutralne

- Vuetify nie dostarcza narzędzi PWA — używamy `vite-plugin-pwa` ([ADR-0005](0005-pwa-offline-first.md)).
- Nie używamy Vuetify Labs ani komponentów eksperymentalnych w kodzie produkcyjnym.
- **Wymuszony upgrade Vite:** `vite-plugin-pwa@2` wymaga `vite ^7 || ^8` i `node >= 20.19`,
  a prototyp stoi na Vite 5. Docelowo: **Vite 7 + Node 22.22+** (zgodne z `.nvmrc` = 22 i `engines`).
  To praca jednorazowa w zadaniu `F-01`, nie dług.
- Vuetify 4.0 wydano 2026-02-23; linia 3.x ma wsparcie do 2027-07-27. Wybieramy 4.x, bo
  projekt startuje od zera i nie ma kodu do migracji z 3.x — ale oznacza to, że większość
  poradników w sieci dotyczy jeszcze 3.x. **Sprawdzaj dokumentację dla wersji z `package.json`.**
- Prototyp używa klas `.top` i `.bottom`, które kolidują z klasami pomocniczymi Vuetify.
  Przy migracji layoutu szkielet dostaje klasy `v-*`, a nazwy `utd-*` dla własnych.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| **Quasar 2.35.0** (runner-up) | Jedyny kandydat z **wbudowanym, oficjalnym trybem PWA** (Workbox, `/src-pwa`, własny manifest i SW, `quasar build -m pwa`) oraz bogatszym `QTable` (Column Picker, popup editing, grid mode). Odrzucony z powodu **struktury projektu**: customizacja motywu (`quasar.variables.scss`) działa **wyłącznie w aplikacjach zarządzanych przez Quasar CLI** — wejście w CLI oznacza przebudowę obu workspace'ów pod układ Quasara i rezygnację z `packages/ui` jako wspólnej biblioteki. Wariant „Quasar Vite Plugin" (do istniejącej appki) **nie daje trybu PWA ani zarządzania ikonami** — czyli tracimy główną zaletę Quasara, zachowując jego koszt. Dodatkowo CLI `@quasar/app-vite@3.10.2` wymaga `vue-router >= 5` (projekt ma 4.x), a dokumentacja wariantu Vite Plugin zwraca 404 (ryzyko nieudokumentowane). **Gdyby wbudowane PWA okazało się wąskim gardłem, wracamy do Quasara nowym ADR-em** — koszt wymiany jest ograniczony do `packages/ui` i widoków. |
| **PrimeVue 5** | **Dealbreaker prawny.** `primevue@5.0.2` ma licencję PrimeUI (nie MIT): darmowa Community License tylko dla organizacji poniżej progu przychodowego i zatrudnienia, **wymagany license key**, zakaz reverse-engineeringu. Dla instytucji publicznej (Ordynariat Polowy) to ryzyko organizacyjne i prawne, którego nie da się rozwiązać technicznie. |
| **Naive UI** | Nowoczesny i lekki, ale dokumentacja głównie angielska/chińska, ekosystem mniejszy, brak tak dojrzałej tabeli server-side, mniej gotowych wzorców dla paneli administracyjnych. |
| **Element Plus** | Dojrzały, ale zorientowany na desktop i styl „chiński enterprise"; słabsza ergonomia mobilna — a aplikacja pielgrzyma jest **mobile-first**. |
| **Nuxt UI 4** | Ma oficjalną ścieżkę instalacji „dla Vue" (bez Nuxt), ale ciągnie `@nuxt/kit`, `@tiptap/*` i **Tailwind CSS ^4** — wprowadzenie Tailwinda jest sprzeczne z ustaleniem projektu (system komponentów bez Tailwinda) i dodaje duży narzut zależności. |
| **Tailwind CSS + headless (Reka UI)** | Maksymalna kontrola nad wyglądem, ale każdy komponent trzeba zbudować samodzielnie — łącznie z tabelą danych i formularzami. To praca, której chcemy uniknąć, i ryzyko niespójności. |
| **Pozostanie przy ręcznym CSS** | Nie rozwiązuje problemu panelu administracyjnego ani dostępności; przy dwóch aplikacjach grozi rozjazdem stylów. |

## Powiązane

- [ADR-0005](0005-pwa-offline-first.md) — PWA dostarczana przez `vite-plugin-pwa`, nie przez framework
- [ADR-0007](0007-routing-history-mode.md) — dwa frontendy współdzielące `packages/ui`
- Analiza: [`docs/recon/03-ui-framework-eval.md`](../recon/03-ui-framework-eval.md) — pełne źródła i daty weryfikacji faktów
- Źródła: [Vuetify — theme](https://vuetifyjs.com/en/features/theme/) · [Vuetify — SASS variables](https://vuetifyjs.com/en/features/sass-variables/) · [Vuetify — data tables](https://vuetifyjs.com/en/components/data-tables/server-side-tables/) · [Vuetify — LTS](https://vuetifyjs.com/en/introduction/long-term-support/) · [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) · [Quasar — PWA](https://quasar.dev/quasar-cli-vite/developing-pwa/introduction) · [PrimeUI licences](https://primeui.dev/licenses)
- Issues: `F-01`..`F-20`, `E-01`..`E-12`
