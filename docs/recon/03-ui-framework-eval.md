# Recon 03 — Wybór frameworka UI (Vue) dla Ordynariat App

- **Data analizy:** 2026-10-11
- **Zakres:** wybór frameworka UI do migracji z ręcznego CSS (`legacy/pielgrzym-vue/src/style.css`) na rzecz SPA+PWA (app pielgrzyma) i osobnej aplikacji admin (Airtable-like).
- **Charakter:** READ-ONLY. Źródłem prawdy o repo są pliki wskazane w cytatach.

> **Uwaga o ścieżkach:** w trakcie rekonu repozytorium zostało zrestrukturyzowane — `pielgrzym-vue/` przeniesiono do `legacy/pielgrzym-vue/`, a w root pojawił się szkielet monorepo z `package.json` (workspaces: `apps/web`, `apps/admin`, `packages/*`).

---

## 1. Metoda

Wszystkie fakty weryfikowane u źródła (oficjalna dokumentacja, pliki publikowane w paczkach npm, registry npm, API jsDelivr). Data sprawdzenia wersji i dokumentacji: **2026-10-11**, o ile nie podano inaczej.

| # | Źródło (URL) | Co z niego wzięto |
| --- | --- | --- |
| M1 | `legacy/pielgrzym-vue/src/style.css` | tokeny CSS (l.2–15), `border-radius: 0 !important` (l.16), motyw ciemny (l.215–227), breakpoint 1024px (l.162–185) |
| M2 | `legacy/pielgrzym-vue/package.json` | stack: vue ^3.4, vite ^5, vue-router ^4, pinia ^4, leaflet ^1.9.4, svguitar ^2.5.5; brak Vitest (test = 2 skrypty node) |
| M3 | `package.json` (root) | workspaces `apps/web`, `apps/admin`, `packages/*`; engines node >=22; brak powiązania z Quasar CLI |
| M4 | `docs/superpowers/plans/2026-09-10-pielgrzym-vue.md` | globalne ograniczenie: „Radius 0px wszędzie, font Poppins, primary `#35444C`" |
| M5 | `docs/adr/README.md`, `docs/adr/0000-szablon.md` | konwencja ADR (1 decyzja = 1 plik, ADR przed kodem) |
| M6 | https://registry.npmjs.org/{pkg}/latest | wersje `latest`, `peerDependencies`, `engines` |
| M7 | https://data.jsdelivr.com/v1/package/npm/{pkg} | dist-tagi, listy wersji |
| M8 | https://cdn.jsdelivr.net/npm/{pkg}@{ver}/package.json i /LICENSE.md | pole `license`, treść licencji (PrimeVue) |
| M9 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/vuetify/src/styles/settings/_variables.scss | `$border-radius-root: 4px !default;` — realna nazwa zmiennej |
| M10 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/introduction/long-term-support.md | tabela LTS: Vuetify 4.x active od 2026-02-23; 3.x maintained do 2027-07-27 |
| M11 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/sass-variables.md | `styles.configFile` + `@use 'vuetify/settings' with (...)` |
| M12 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/theme.md | `createVuetify({ theme: { themes: { light: { colors } } } })` |
| M13 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/treeshaking.md | `vite-plugin-vuetify` (automatyczny treeshaking) |
| M14 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/getting-started/unit-testing.md | Vitest + `@vue/test-utils` + `resize-observer-polyfill`, `server.deps.inline: ['vuetify']` |
| M15 | https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/components/data-tables/basics.md | API `v-data-table` (sortowanie, wyszukiwanie, paginacja, grupowanie, selekcja wierszy) |
| M16 | https://vuetifyjs.com/llms.txt | 200 linii katalogu dokumentacji — **brak jakiejkolwiek strony o PWA/service workerze** |
| M17 | https://quasar.dev/start/quasar-cli | Quasar CLI, Node v22+, tryby SPA/SSR/SSG/PWA/BEX/Electron/Capacitor |
| M18 | https://quasar.dev/start/pick-quasar-flavour | tabela 3 wariantów; „Quasar Vite Plugin" = wariant embeddable do istniejącej appki |
| M19 | https://quasar.dev/quasar-cli-vite/developing-pwa/configuring-pwa | `/src-pwa` (manifest.json, register-sw, sw/custom-sw.js), Workbox, `workboxMode: 'InjectManifest'` |
| M20 | https://quasar.dev/quasar-cli-vite/developing-pwa/handling-service-worker | `register-service-worker`, `import.meta.env.QUASAR_SERVICE_WORKER_FILE` |
| M21 | https://quasar.dev/style/sass-scss-variables | `/src/css/quasar.variables.sass\|scss`; „applies to Quasar CLI managed apps only"; restart dev servera po dodaniu pliku |
| M22 | https://quasar.dev/vue-components/table | QTable: filtrowanie, sortowanie, selekcja, paginacja (także server-side), grid mode, scoped slots, Column Picker |
| M23 | https://quasar.dev/options/accessibility | oficjalna strona a11y „v2.25+" |
| M24 | https://primevue.dev/ (strona główna) | wersja 5.x, opis „premium UI library … 90+ components" |
| M25 | https://cdn.jsdelivr.net/npm/primevue@5.0.2/LICENSE.md | **PrimeUI License** — Community/Commercial, wymagany license key |
| M26 | https://cdn.jsdelivr.net/npm/primevue@5.0.2/README.md | odnośnik licencji → https://primeui.dev/licenses |
| M27 | https://element-plus.org/en-US/component/table.html | `el-table` + `el-table-v2` (virtualized) |
| M28 | https://www.naiveui.com/ (+ registry) | wersja 2.45.3, MIT, `engines.node >=20` |
| M29 | https://ui.nuxt.com/getting-started/installation/vue | oficjalna ścieżka instalacji „dla Vue" (bez Nuxt) istnieje (HTTP 200) |
| M30 | https://vite-pwa-org.netlify.app/ + https://registry.npmjs.org/vite-plugin-pwa/latest | `vite-plugin-pwa@2.0.0`, peer `vite ^3–^8`, Workbox 7.4.1 |
| M31 | https://primeui.dev/licenses/community (odnośnik z LICENSE.md) | warunki Community License |

### Czego NIE udało się zweryfikować

- GitHub API jest niedostępny w tym sandbocie (HTTP 403/HTML) → **daty publikacji poszczególnych wydań** (np. Quasar 2.35.0, Element Plus 2.14.7, PrimeVue 5.0.0) — **nie zweryfikowano**. Data pewna: Vuetify 4.0 = **2026-02-23** (M10).
- `vuetifyjs.com` renderuje treść po stronie klienta → strony HTML zwracały 200 z pustym tekstem; użyto surowych plików `.md`/API z M9–M15 i katalogu M16.
- `quasar.dev/start/quasar-vite-plugin` → **404**; wariant istnieje (M18), ale jego dokumentacji **nie zweryfikowano**.
- **Konkretne liczby bundle size** dla Vuetify/Quasar/Element Plus — w oficjalnej dokumentacji **nie opublikowano**; „nie zweryfikowano". Jedyna twarda dana o rozmiarze dotyczy `vite-plugin-pwa@2.0.0` (nie frameworka).
- `@quasar/quasar-app-extension-pwa` → **404 na npm** (nazwa nie istnieje). Obecna nazwa pakietu PWA to wbudowany tryb PWA w `@quasar/app-vite` (M19, M20). Kontekst zadania („Quasar ma @quasar/quasar-app-extension-pwa i własny CLI") jest **nieaktualny** — to app extension Quasar v1.
- `naive-ui` i `primevue.dev/` — dokumentacja kliencka; wersje/licencje wzięte z registry, nie z docs.

---

## 2. Tabela porównawcza

| Kryterium | **Vuetify** | **Quasar** | **PrimeVue** | **Element Plus** | **Naive UI** | **Nuxt UI** |
| --- | --- | --- | --- | --- | --- | --- |
| Stable (2026-10-11) | **4.2.4** (M6) | **2.35.0** + CLI `@quasar/app-vite` 3.10.2 (M6, M19) | **5.0.2** (M6, M7) | **2.14.7** (M6) / 2.14.6 w docs (M27) | **2.45.3** (M6) | **4.11.3** (M6) |
| Data wydania | 4.0 = **2026-02-23** (M10); 4.2.4 — nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano |
| Vue | peer `vue ^3.5.0 \|\| ^3.6.0-0`; TS `>=4.7` (M6) | peer `vue ^3.2.29`, `vue-router >=5`, pinia 2–4 (M6) | `@primevue/core` peer `vue ^3.5.0` (M6) | peer `vue ^3.3.7` (M6) | peer `vue ^3.0.0` (M6) | peer m.in. `vue-router ^4.5\|^5`, `tailwindcss ^4` (M6) |
| Status utrzymania | 4.x **Active**; 3.x maintained do **2027-07-27** (M10) | 2.x aktywny, docs serwują wersję 2.35.0 (M17) | 5.x aktywny, ale **komercyjny** (M25) | aktywny (M27) | aktywny (M6) | aktywny (M6) |
| Licencja | **MIT** (M8) | **MIT** (M8) | **PrimeUI License — NIE MIT** (M25) | **MIT** (M8) | **MIT** (M8) | **MIT** (M8) |
| Node | brak twardego `engines` w pakiecie; `vite-plugin-pwa` wymaga `>=20.19` (M30) | framework `node >=22.0.0`; CLI `^22.22\|^24\|^26\|^28\|^30` (M6) | — | — | `>=20` (M6) | `^20.19 \|\| >=22.12` (M6) |
| PWA — oficjalna ścieżka | **brak**. Zero wzmianek o PWA/SW/workboxie w katalogu docs (M16) → `vite-plugin-pwa@2.0.0` (M30) | **wbudowany tryb PWA** (`/src-pwa` + Workbox), `quasar build -m pwa` (M19, M20) | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano |
| Własne narzędzie SW/manifest | nie (M16) | **tak** — generuje SW, manifest, ikony (M19) | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano |
| SPA-only, bez SSR | tak (Vite plugin, M13) | tak — tryb `spa` (M17) | tak (M24) | tak | tak | tak |
| Docker / static hosting | build → `dist/` → dowolny statyk (M3: `infra/caddy`) | build → `dist/spa` / `dist/pwa` → statyk (M17) | j.w. | j.w. | j.w. | j.w. |
| Bundle size | automatyczny treeshaking przez `vite-plugin-vuetify`; **liczb brak** (M13) | **liczb brak** | „nie zweryfikowano" | „nie zweryfikowano" | „nie zweryfikowano" | „nie zweryfikowano" |
| Data grid / CRUD | **`v-data-table`** (+ `v-data-table-server`, `-virtual`): sort, search, paginacja, grupowanie, selekcja wierszy (M15) | **`QTable`**: filtrowanie, sort, selekcja, paginacja server-side, grid mode, Column Picker, popup editing (M22) | DataTable + row editing — komponent istnieje (M24), a11y/editing **nie zweryfikowano** | `el-table` + `el-table-v2` virtualized (M27) | `n-data-table` — **nie zweryfikowano** (docs 404) | `UTable` na `@tanstack/vue-table` (M6: dep) |
| Radius 0 wymuszalny centralnie | **TAK** — `$border-radius-root: 0px` skaluje wszystkie `$rounded-*` (M9, M11) | **TAK** — `quasar.variables.scss` (M21), ale tylko w Quasar CLI managed app | przez design tokens — nie zweryfikowano | zmienne CSS/SASS — nie zweryfikowano | przez `css-render` — nie zweryfikowano | `--ui-radius` (widoczne w M29) |
| Custom paleta | `theme.themes.light.colors` w `createVuetify` (M12) | `quasar.variables.scss` + Color Palette (M21) | Theme Designer (M24) | zmienne CSS (M27) | theme overrides (M28) | `app.config.ts` — nie zweryfikowano |
| TypeScript | pełne typy, peer `typescript >=4.7` (M6) | oficjalna strona TypeScript Support, CLI peer `typescript >= 5` (M6) | tak (M24) | tak | tak (opis pakietu, M6) | tak (M6) |
| i18n / date | `v-locale-provider`, adaptery dat (M16 katalog) | Language Packs + `$q.lang`, RTL (M17) | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | `@internationalized/date` (M6) |
| Testy (Vitest + VTU) | **udokumentowane** (M14) | oficjalna strona Testing & Auditing (M17) | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano |
| A11y | oficjalna strona Accessibility (M16) | oficjalna strona Accessibility, „v2.25+" (M23) | nie zweryfikowano | nie zweryfikowano | nie zweryfikowano | przez `reka-ui` (M6) |
| Multi-app (2 appki, 1 design system) | biblioteka + Vite plugin → wpina się w istniejące `apps/*` (**M3**) | CLI narzuca `/src-pwa`, `/src/css/quasar.variables.*` — własna struktura projektu (M19, M21) | — | — | — | wymaga `@nuxt/kit` (M6) |
| Dopasowanie do estetyki instytucjonalnej | Material Design ≠ radius 0; do nadpisania (M9) | własny design language, gęsty (M22) | własny (M24) | chiński design system | własny, „clean" | Tailwind-based |

---

## 3. Analiza

### Vuetify 4 — **rekomendacja**
**Mocne:** MIT na najnowszej wersji (M8); v4 stabilne od 2026-02-23 i aktywnie rozwijane, v3 ma LTS do 2027-07-27 (M10) → brak presji na migrację w obie strony. Motyw jest **deklaratywny w JS** (M12), a radius gasi się **jedną zmienną SASS** (M9). `v-data-table` domyka wymóg panelu admin (M15). Nie wymaga własnego CLI — wchodzi do istniejącego `apps/web` i `apps/admin` przez `vite-plugin-vuetify` (M3, M13). Testy i a11y mają oficjalne strony (M14, M16).
**Słabe:** v4 jest młode (8 miesięcy) i ma udokumentowane breaking changes względem v3 + oficjalne narzędzie migracyjne (Vuetify MCP) — dla *nowego* projektu to nieistotne, ale oznacza, że ekosystem tutoriali jest jeszcze w większości „v3". Material Design domyślnie łamie `radius 0` i „Don't: rounded corners" z `docs/reference/stitch-mockups/design.md` l.36 — trzeba to wyłączyć świadomie.
**Dealbreakery:** **brak PWA w oficjalnym zakresie** (M16). To realny koszt: trzeba dodać `vite-plugin-pwa@2.0.0`, który wymaga Vite ^7/^8 i Node >=20.19 (M30), a projekt legacy stoi na Vite ^5 (M2) → wymuszony upgrade Vite. Nie jest to bloker, ale to praca do zaplanowania.

### Quasar 2 — **runner-up, najlepsze PWA**
**Mocne:** jedyny kandydat z **wbudowanym, oficjalnym trybem PWA** — Workbox, manifest, ikony, `custom-sw.js`, tryby SPA/SSR/SSG z jednego projektu (M17, M19, M20). `QTable` jest bogatszy niż `v-data-table` (server-side pagination, Column Picker, popup editing — M22) i bliższy wymaganiu „Airtable-like". MIT (M8). Pełne wsparcie desktop+mobile z jednego kodu, co pasuje do docelowego „PWA + przyszłe apki mobilne".
**Słabe / dealbreakery dla TEGO projektu:**
1. **Struktura projektu.** Customizacja motywu istnieje **wyłącznie w Quasar CLI managed apps** („This applies to Quasar CLI managed apps only", M21) — czyli `/src/css/quasar.variables.sass`. Repo ma już szkielet monorepo z `apps/web`, `apps/admin`, `packages/ui` (M3). Wejście w Quasar CLI oznacza przebudowę obu workspace'ów pod układ Quasara i rezygnację z `packages/ui` jako wspólnej biblioteki, albo użycie wariantu „Quasar Vite Plugin", który **nie daje** trybu PWA ani zarządzania ikonami (M18) — czyli tracimy główną zaletę Quasara.
2. **Wersje.** CLI `@quasar/app-vite@3.10.2` ma peer `vue-router >= 5` (M6), a projekt legacy stoi na `vue-router ^4.3` (M2). To dodatkowa migracja (vue-router 5 = 5.4.0, M6) przed startem.
3. Node: CLI wspiera `^22.22 || ^24 || ^26 || ^28 || ^30` (M6) — OK przy Node 24, ale wyklucza Node 23 i wymusza konkretne linie.
4. Nie zweryfikowano dokumentacji „Quasar Vite Plugin" (404, patrz Metoda) → ryzyko integracji z monorepo jest **nieudokumentowane**.

### PrimeVue 5 — **odpada (licencja)**
`primevue@5.0.2` ma pole `license: "SEE LICENSE IN LICENSE.md"`, a `LICENSE.md` to **PrimeUI License**: „family of commercial UI libraries by PrimeTek Informatics", z Community License darmową tylko dla organizacji o przychodzie < 1 mln USD, < 5 deweloperów, < 10 pracowników, < 3 mln USD finansowania; **wymagany license key** (weryfikacja offline; brak/expired klucza może wyświetlać notice) i zakaz reverse-engineeringu (M25). Dla instytucji publicznej (Ordynariat Polowy) to ryzyko prawne i organizacyjne, którego nie da się rozwiązać technicznie. Wersja `4.5.5` pozostaje oznaczona jako `v4-stable` (M7) — **jej licencji nie zweryfikowałem**, ale jest to linia poprzednia, nie bieżąca. **Dealbreaker.**

### Element Plus 2.14.7
MIT (M8), `el-table` + virtualized `el-table-v2` (M27) pokrywają admin. Ale: to design system w estetyce chińskiej (duże promienie, cienie, niebieski primary), najdalej od „austere, institutional, radius 0" z `design.md` l.24 i l.36. Dokumentacja a11y/i18n/Vitest **nie zweryfikowana**. **Dealbreaker miękki:** wysokie ryzyko walki z domyślnymi stylami bez korzyści, której nie ma Vuetify ani Quasar.

### Naive UI 2.45.3
MIT, `engines.node >=20` (M6), chwalone theme overrides. Ale: dokumentacja `/en-US/os-theme/components/data-table` zwraca **404** (M28) — **nie zweryfikowałem** istnienia/możliwości data table, ani statusu projektu poza publikacjami npm. Mniejsza społeczność → wyższe ryzyko utrzymania dla projektu instytucjonalnego na lata. **Odpada na rzecz kandydatów z lepszą weryfikacją.**

### Nuxt UI 4.11.3
Oficjalna ścieżka instalacji „dla Vue" istnieje (M29), więc **nie jest** prawdą, że wymaga Nuxt. Ale pakiet ciągnie `@nuxt/kit`, `@tiptap/*`, `tailwindcss ^4`, `reka-ui` (M6) — to duży narzut i **wprowadza Tailwind**, którego spec projektu wprost zabraniał („Czysty CSS, bez Tailwinda", `docs/superpowers/specs/2026-09-10-pielgrzym-vue-design.md` l.14). **Dealbreaker dla tej migracji.**

### Inni kandydaci
Nie znalazłem poważnego kandydata poza wymienionymi, który spełniałby jednocześnie: MIT, data grid, brak SSR, brak narzutu Tailwinda/Nuxt i centralny radius 0. [inferred na podstawie M16–M31.]

---

## 4. Rekomendacja

**Zwycięzca — aplikacja pielgrzyma: Vuetify 4.x.**
**Zwycięzca — aplikacja admin: Vuetify 4.x (ten sam framework, ten sam preset motywu).**

Uzasadnienie (5 zdań):
1. Tylko Vuetify łączy **MIT na bieżącej wersji** (M8) z aktywnym wydaniem 4.x od 2026-02-23 i LTS dla 3.x do 2027 (M10), co daje przewidywalne utrzymanie bez presji deadline'u.
2. Wymóg „radius 0px wszędzie" (`docs/superpowers/plans/2026-09-10-pielgrzym-vue.md` l.15) realizuje się **jedną linią** — `$border-radius-root: 0px` (M9) — zamiast dzisiejszego `border-radius: 0 !important` z `legacy/pielgrzym-vue/src/style.css` l.16, a paletę `#35444C` wpisuje się deklaratywnie w `theme.themes.light.colors` (M12).
3. `v-data-table` (sort, search, paginacja, grupowanie, selekcja — M15) plus `v-data-table-server` pokrywa panel admin „Airtable-like" bez sięgania po zewnętrzny grid, a testy (Vitest + VTU, M14) i a11y (M16) mają oficjalne wsparcie.
4. Vuetify jest **biblioteką**, nie frameworkiem z własnym CLI — wchodzi w istniejący szkielet `apps/web` + `apps/admin` + `packages/ui` (M3) bez przebudowy, czego Quasar CLI nie oferuje (M21).
5. Koszt tej decyzji jest znany i policzalny: brak wbudowanego PWA (M16) → `vite-plugin-pwa@2.0.0` (M30) i wymuszony upgrade Vite z ^5 (M2) do ^7/^8 — praca jednorazowa, w przeciwieństwie do dealbreakera licencyjnego PrimeVue (M25) czy strukturalnego Quasara (M21).

**Runner-up: Quasar 2.35.0** — wybrać go, jeśli priorytetem jest wbudowany PWA/offline i jeden kod na PWA+mobile+desktop (M19), a zespół zaakceptuje pracę w układzie Quasar CLI i migrację `vue-router` do v5 (M6). Wtedy Quasar zastępuje Vuetify w **obu** aplikacjach — mieszanie dwóch frameworków w jednym design systemie byłoby gorsze niż wybór słabszego z nich.

> Nie rekomenduję PrimeVue w żadnej wersji: 5.x jest komercyjny z wymaganym kluczem (M25), a 4.x to linia, której statusu licencyjnego i wsparcia nie zweryfikowałem.

---

## 5. Plan migracji (Vuetify 4)

1. **ADR przed kodem.** Zgodnie z `docs/adr/README.md` (M5) zapisz `docs/adr/0001-framework-ui-vuetify.md` z odrzuconymi alternatywami (Quasar — struktura CLI; PrimeVue — licencja; Nuxt UI — Tailwind). Bez zatwierdzonego ADR-a nie dotykaj `packages/ui`.
2. **Pin wersji i upgrade Vite.** W `apps/web` i `apps/admin`: `vue@^3.5` (wymóg peer Vuetify 4, M6), `vite@^7` (lub ^8 — peer `vite-plugin-pwa`, M30), `vuetify@^4.2`, `vite-plugin-vuetify@>=2.1` (M6, M13). Node >= 22.22 zgodnie z root `engines` (M3).
3. **`packages/ui` jako jedno źródło prawdy.** W workspace `packages/ui` (już istnieje, M3) umieść: `theme.ts` (preset palety + `defaults`), `settings.scss`, wspólne komponenty domenowe i **jedyne** źródło tokenów CSS. Oba appki importują ten pakiet; Appki nie definiują własnych kolorów.
4. **Zachowanie tokenów.** Przenieś mapowanie 1:1 z `legacy/pielgrzym-vue/src/style.css` l.2–15 do presetu: `#35444C` → `primary` (i `--primary-container`), `#1f2e35` → `secondary`/darken, `--surface #f9f9f9` i `--surface-lowest #ffffff` → `surface`/`background` + `v-sheet` color, `--outline #73787b`/`--outline-variant #c3c7ca` → obramowania (Vuetify nie ma slotu „outline" w motywie → trzymaj je jako CSS custom properties w `packages/ui/src/tokens.css`). Nie usuwaj `style.css` przed tym krokiem.
5. **Radius 0 globalnie.** Dodaj `apps/*/src/styles/settings.scss` z `@use 'vuetify/settings' with ($border-radius-root: 0px)` i wskaż przez `vuetify({ styles: { configFile: ... } })` (M11). `$border-radius-root: 4px` to korzeń, z którego liczą się `sm/md/lg/xl` (M9) — jedno nadpisanie gasi wszystkie. Dopiero po weryfikacji wizualnej usuń `border-radius: 0 !important` z l.16 legacy CSS.
6. **Poppins + ikony.** Poppins i Material Symbols są już ładowane w `legacy/pielgrzym-vue/index.html` (Google Fonts). Przenieś `<link>` do nowego `index.html`, ustaw `font-family` w SASS Vuetify i skonfiguruj custom icon set na `material-symbols-outlined` (`features/icon-fonts` w katalogu M16), aby zachować istniejące nazwy ikon.
7. **Komponenty rdzeniowe appki pielgrzyma** (mapowanie z obecnych): `TopBar.vue` → `v-app-bar`; `BottomNav.vue` → `v-bottom-navigation`; `Drawer.vue` + sidebar z `.side` (style.css l.175–179) → `v-navigation-drawer` (permanent na ≥1024px, M1 l.162); `.card`/`.list` → `v-card`/`v-list`; `.chip` → `v-chip`; `.btn` → `v-btn` (variant flat, color primary); `.search-input` → `v-text-field`; `.loading`/`.empty` → `v-skeleton-loader`/`v-progress-circular` + `v-empty-state`.
8. **Widoki nietknięte przez systemy:** `ChordDiagram.vue` (svguitar, dynamiczny import) i `MapView.vue` (Leaflet) zostają **własnymi komponentami** w `packages/ui`/`apps/web`. Owrappuj kontener mapy w `v-sheet` z `position: relative`, aby warstwy Leaflet (`.leaflet-container { z-index: 0 }`, M1 l.207) nie wchodziły pod `v-app-bar`/`v-navigation-drawer`.
9. **PWA.** Dodaj `vite-plugin-pwa@2.0.0` (M30) i przenieś `legacy/pielgrzym-vue/public/manifest.webmanifest` + `public/sw.js` do konfiguracji pluginu (Workbox). Zachowaj `theme_color: #35444C` i `background_color #E6E6E6`. Ręczny `sw.js` z cache `pielgrzym-v2` **usuń** po wdrożeniu Workboxa — dwa SW na jednym scope to konflikt.
10. **Admin.** `apps/admin` na `v-data-table-server` (paginacja/sort/filtr server-side) + `v-dialog` do edycji wiersza; features w `apps/admin/src/features/` (katalog istnieje, M3). Ten sam preset motywu z `packages/ui` ⇒ admin wygląda jak instytucja, nie jak produkcyjny dashboard.
11. **Testy i Docker.** Skonfiguruj Vitest + `@vue/test-utils` + `resize-observer-polyfill` z `server.deps.inline: ['vuetify']` (M14) — obecnie repo ma tylko dwa skrypty node (`check-chords.mjs`, `check-mock.mjs`, M2). Build obu appek → statyk serwowany przez `infra/caddy` (M3) z fallbackiem SPA na `index.html`.
12. **Sprzątanie (na końcu, nie na początku).** Do usunięcia po zielonych testach: `border-radius: 0 !important` (M1 l.16), reguły `.top`, `.bottom`, `.drawer`, `.card`, `.chip`, `.btn` (M1 l.46–79, 94–120, 187–198) — **uwaga: `.top` i `.bottom` to nazwy kolizyjne z klasami Vuetify** (M16: `.v-*` + utilities) [inferred — kolizji nie zweryfikowałem eksperymentalnie]; usuń też duplikat tokenów, zostawiając tylko `packages/ui`. Blok `[data-theme="dark"]` (M1 l.215–227) **przenieś**, nie usuwaj — Vuetify ma własne dark theme (M12), ale wymaga przeliczenia palety na jego sloty. `legacy/pielgrzym-vue/` zostaw jako archiwum do czasu, aż appka pielgrzyma przejdzie testy akceptacyjne.

---

## 6. Źródła

**Repozytorium (lokalne):**
- `legacy/pielgrzym-vue/src/style.css` — tokeny, radius, motyw ciemny, breakpoint
- `legacy/pielgrzym-vue/package.json` — stack legacy
- `legacy/pielgrzym-vue/index.html`, `public/manifest.webmanifest`, `public/sw.js`
- `package.json` (root) — workspaces, engines
- `docs/superpowers/plans/2026-09-10-pielgrzym-vue.md`, `docs/superpowers/specs/2026-09-10-pielgrzym-vue-design.md`
- `docs/reference/stitch-mockups/design.md` (i `docs/reference/design-ordynariat-portal.md`)
- `docs/adr/README.md`, `docs/adr/0000-szablon.md`

**Vuetify:**
- https://registry.npmjs.org/vuetify/latest
- https://cdn.jsdelivr.net/npm/vuetify@4.2.4/package.json
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/vuetify/src/styles/settings/_variables.scss
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/introduction/long-term-support.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/sass-variables.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/theme.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/features/treeshaking.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/getting-started/unit-testing.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/components/data-tables/basics.md
- https://cdn.jsdelivr.net/gh/vuetifyjs/vuetify@master/packages/docs/src/pages/en/getting-started/upgrade-guide.md
- https://vuetifyjs.com/llms.txt
- https://vuetifyjs.com/en/features/sass-variables/ · https://vuetifyjs.com/en/features/theme/ · https://vuetifyjs.com/en/components/data-tables/basics/ · https://vuetifyjs.com/en/getting-started/installation/

**Quasar:**
- https://registry.npmjs.org/quasar/latest · https://registry.npmjs.org/@quasar/app-vite/latest
- https://cdn.jsdelivr.net/npm/quasar@2.35.0/package.json · https://cdn.jsdelivr.net/npm/@quasar/app-vite@3.10.2/package.json
- https://quasar.dev/start/quasar-cli
- https://quasar.dev/start/pick-quasar-flavour
- https://quasar.dev/quasar-cli-vite/developing-pwa/introduction
- https://quasar.dev/quasar-cli-vite/developing-pwa/configuring-pwa
- https://quasar.dev/quasar-cli-vite/developing-pwa/handling-service-worker
- https://quasar.dev/style/sass-scss-variables
- https://quasar.dev/vue-components/table
- https://quasar.dev/options/accessibility
- https://quasar.dev/quasar-cli-vite/testing-and-auditing · https://quasar.dev/quasar-cli-vite/typescript-support

**PrimeVue / PrimeUI:**
- https://registry.npmjs.org/primevue/latest · https://registry.npmjs.org/@primeui/license-manager
- https://cdn.jsdelivr.net/npm/primevue@5.0.2/LICENSE.md
- https://cdn.jsdelivr.net/npm/primevue@5.0.2/README.md
- https://cdn.jsdelivr.net/npm/primevue@5.0.2/package.json
- https://primevue.dev/ · https://primevue.dev/theming/styled/ · https://primevue.dev/datatable/ · https://primevue.dev/changelog/ · https://primevue.dev/migration/v5/
- https://primeui.dev/licenses · https://primeui.dev/licenses/community
- https://data.jsdelivr.com/v1/package/npm/primevue

**Element Plus / Naive UI / Nuxt UI:**
- https://registry.npmjs.org/element-plus/latest · https://cdn.jsdelivr.net/npm/element-plus@2.14.7/package.json
- https://element-plus.org/en-US/component/table.html
- https://registry.npmjs.org/naive-ui/latest · https://cdn.jsdelivr.net/npm/naive-ui@2.45.3/package.json · https://www.naiveui.com/
- https://registry.npmjs.org/@nuxt/ui/latest · https://cdn.jsdelivr.net/npm/@nuxt/ui@4.11.3/package.json
- https://ui.nuxt.com/getting-started/installation/vue · https://ui.nuxt.com/components/table

**PWA / tooling:**
- https://registry.npmjs.org/vite-plugin-pwa/latest · https://cdn.jsdelivr.net/npm/vite-plugin-pwa@2.0.0/package.json
- https://vite-pwa-org.netlify.app/guide/register-service-worker
- https://registry.npmjs.org/vue-router/latest

**Niedostępne w sandbocie (odnotowane jako luka):** https://api.github.com/* (HTTP 403/HTML), `quasar.dev/start/quasar-vite-plugin` (404), `naiveui.com/en-US/os-theme/components/data-table` (404), `primevue.org/*` → przekierowanie na `primevue.dev`.
