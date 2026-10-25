# ADR-0016: Lokalne hostowanie fontów i ikon (bez Google Fonts)

- **Status:** Zatwierdzony
- **Data:** 2026-10-25
- **Decydenci:** właściciel produktu (pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `packages/ui`, `docs/architecture/wydajnosc.md`
- **Powiązane:** ADR-0005 (offline-first), ADR-0010 (RODO), ADR-0015 (Quasar)

## Kontekst

Prototyp ładował Poppins i Material Symbols z `fonts.googleapis.com`. Service
worker pomijał żądania cross-origin, więc po wejściu w tryb offline ikony
renderowały się jako ligatury („menu", „event_note"), a tekst spadał do
`sans-serif`. To psuje główny scenariusz produktu — aplikację w terenie bez
zasięgu. Dodatkowo każde żądanie do Google ujawnia adres IP użytkownika
podmiotowi trzeciemu (RODO, ADR-0010 § 10).

Repozytorium od początku używa `@fontsource/poppins` (Poppins, wersja 5.3.0)
oraz `@quasar/extras` z zestawem ikon `mdi-v7` (Quasar, ADR-0015). Oba pakiety
dostarczają pliki `woff2` do bundla Vite — nie ma potrzeby pobierania ich
z sieci w runtime.

## Decyzja

**Przyjmujemy wyłącznie lokalne pliki fontów i ikon, bundlowane przez Vite
i objęte precache Workboxa; aplikacja nie wykonuje żadnego żądania do
`fonts.googleapis.com` ani `fonts.gstatic.com`.**

1. Poppins: `@fontsource/poppins` w wagach 400, 500, 600, 700, tylko podzbiory
   `latin` i `latin-ext` (polskie znaki). Import w `apps/web/src/main.ts`.
2. Ikony: `@quasar/extras/mdi-v7` (`materialdesignicons-webfont.woff2`)
   zamiast Material Symbols. Zestaw jest już używany przez Quasara i nie
   wymaga nowej zależności ani subsektyzacji w runtime.
3. `font-display: swap` pochodzi z deklaracji `@font-face` pakietów; `woff2`
   trafia do `globPatterns` Workboxa (P-01/P-02), więc działa offline.
4. Licencje (SIL OFL 1.1 dla Poppins, Apache 2.0/Pictogrammers dla ikon)
   leżą w `apps/web/src/assets/fonts/LICENSE.txt`.
5. Zakaz dodawania `<link>` do Google Fonts i jakichkolwiek zewnętrznych
   domen fontowych — pilnuje tego test `no-google-fonts.test.ts`.

## Konsekwencje

### Pozytywne

- Offline działa bez pobierania czegokolwiek z sieci: po pierwszej wizycie
  Poppins i ikony są w Cache Storage.
- Brak transferu adresu IP użytkownika do Google (RODO).
- Zero nowych zależności: oba pakiety już są w stacku.
- Jeden zestaw ikon w całej aplikacji (mdi-v7, ADR-0015).

### Negatywne / koszty

- Zestaw fontów to ok. **457 kB** (Poppins ok. 54 kB + ikony ok. 403 kB),
  czyli powyżej orientacyjnego budżetu 400 kB z P-02. Ikony to pełny font
  MDI; jeśli budżet stanie się twardy, trzeba go podzielić narzędziem
  (np. `glyphanger`/`fonttools`) — wymaga to osobnego zadania i ADR-a.
- Nowa ikona spoza MDI wymaga dodania jej do paczki `@quasar/extras` albo
  własnego pliku; nie ma automatycznego podziału na używane ligatury.

### Neutralne

- Nazwy ikon są inne niż w Material Symbols (np. `mdi-cog` zamiast
  `settings`), ale Quasar mapuje je przez `iconSet` — użytkownik widzi ten
  sam glif.
- `manifest.webmanifest` generuje `vite-plugin-pwa`; ikony PWA pozostają
  w `apps/web/public/icons/`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Google Fonts (stan prototypu) | Nie działa offline, ujawnia IP użytkownika, łamie ADR-0005/0010. |
| Pełny Material Symbols variable | Kilka MB w precache — przekracza budżet i czas pierwszego ładowania. |
| Własny podzbiór Material Symbols | Wymaga narzędzia do subsektyzacji i utrzymywania listy ligatur; mdi-v7 już jest w stacku. |
| `@fontsource` dla Material Symbols | Nowa zależność i nadal pełny font; bez zysku względem mdi-v7. |

## Powiązane

- `apps/web/src/main.ts` — importy fontów i ikon
- `apps/web/src/assets/fonts/LICENSE.txt` — licencje i atrybucja
- `apps/web/vite.config.ts` — `globPatterns` z `woff2`
- Testy: `src/assets/fonts/__tests__/`
