# Pielgrzym Vue — Design (2026-09-10)

## Cel
Vue 3 + Vite jako wierne odtworzenie `stitch_cyfrowy_przewodnik_pielgrzyma` (12 ekranów).
Wariant A: diagramy chwytów gitarowych TYLKO z biblioteki, zero własnego renderera.

## Decyzje (zatwierdzone)
- Zakres: cały przewodnik (Plan / Modlitwa / Śpiewnik / Mapa / Duch + Kontakt).
- Dane: statyczny JSON w repo, ulubione w localStorage. Bez backendu.
- Silnik akordów: `svguitar` (MIT, 2.5.x, aktualizacja 08.2026). Wrapper `ChordDiagram.vue`.
- Słownik chwytów: `src/data/chords.json` (~15 akordów użytych w pieśniach: D G A C e a d E h…),
  wyciągnięte z `@chordkit/dictionary`, nie pisane ręcznie.
  # ponytail: tylko chwyty użyte w pieśniach, pełny słownik gdy zajdzie potrzeba
- Styl: zmienne z `design.md` (`--utd-color-primary: #35444C`, Poppins, radius 0px). Czysty CSS, bez Tailwinda.
- Transpozycja v1: tylko wyświetlanie; przyciski transpose/A A martwe z tooltipem. Pełna via `@chordkit/theory` później.

## Struktura
- Lokalizacja: `pielgrzym-vue/` obok `stitch_*`, oryginał nietknięty.
- Deps: `vue`, `vue-router`, `svguitar`. Dev: `vite`, `@vitejs/plugin-vue`.
- Pliki:
  - `src/main.js`, `src/router.js` (`/plan`, `/modlitwa`, `/spiewnik`, `/spiewnik/:id`, `/mapa`, `/kontakt`)
  - `src/App.vue`, `src/style.css` (tokeny)
  - `src/components/TopBar.vue`, `BottomNav.vue`, `ChordDiagram.vue`
  - `src/views/PlanView.vue`, `PrayerView.vue`, `SongbookView.vue`, `SongView.vue`, `MapView.vue`
  - `src/data/songs.json`, `prayers.json`, `plan.json`, `chords.json`
- `ChordDiagram.vue` API: prop `chord: string`. W środku:
  `new SVGuitarChord(el).configure({ tuning: standard, color: '#35444C' }).draw()`.
  Interfejs stabilny — podmiana silnika (np. `chordkit`) to 1 plik.

## Przepływ (SongView / Barka)
1. `/spiewnik/:id` ładuje pieśń z `songs.json` (tekst + akordy inline jak w `widok_utworu_barka/code.html`).
2. Unikalne akordy → pasek `ChordDiagram` (SVG).
3. Zwrotka/refren jako lista linii (tekst + badge akordu), bez własnego SVG.

## Błędy / granice
- Nieznany akord → badge tekstowy, nie crash (`v-if` na brak wpisu w `chords.json`).
- Brak `localStorage` (tryb prywatny) → fallback w pamięci.
- `svguitar` nie ładuje się → sekcja diagramów ukryta, tekst z akordami zostaje.

## Odrzucone (świadomie)
- `vc-chord-diagram`, `vue-guitar-chords` — Vue 2, martwe od 2018/2022.
- Faux-diagramy z divów ze Stitch — hardcode, brak skalowania/transpozycji.
- Tailwind w Vite — zbędny dla 5 widoków; czysty CSS wystarcza.
- `chordkit` full jako silnik v1 — nowszy (03.2026, 6★), mniejsza społeczność; trzymany jako plan B.

## Weryfikacja
- `npm run dev` (lista + Barka renderuje D/G/A), `npm run build` bez błędów.
- Jeden assert: każdy akord z `songs.json` ma wpis w `chords.json` (skrypt `node check-chords.mjs` lub test w `demo()`).

## Self-review
- Placeholdery: brak TBD; wersje: vue ^3.4, vite ^5, vue-router ^4, svguitar ^2.5.
- Spójność: routing pokrywa 5 zakładek BottomNav ze Stitch; tokeny zgodne z `design.md`.
- Zakres: jeden plan implementacji; mapa w v1 jako statyczna lista punktów (bez SDK map).
- Niejednoznaczności: format `chords.json` = format wejściowy `svguitar` (fingers/barres), adapter max. 20 linii.
