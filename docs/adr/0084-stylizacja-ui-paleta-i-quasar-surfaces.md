# ADR-0084: Stylizacja UI — paleta kolorów, miękka geometria i `quasar-surfaces.css`

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium, zespół UI
- **Dotyczy:** [ADR-0015](0015-quasar-zamiast-vuetify.md), `packages/ui/src/quasar-brand.ts`, `packages/ui/src/styles/quasar-surfaces.css`, `AGENTS.md` § 8.3

## Kontekst

Pierwotny [ADR-0015](0015-quasar-zamiast-vuetify.md) wybierał Quasara jako następcę Vuetify oraz zakładał tymczasową paletę `#35444C` / `#E6E6E6`, ostre rogi (`border-radius: 0`) oraz zakaz własnych arkuszy CSS. W trakcie prac nad identyfikacją wizualną Ordynariatu Polowego wdrożono inną paletę (`#34474D` / `#D2D1CB` / `#D9D8D2` / `#1A1A00` / `#171A1B`), miękką geometrię (`12–16 px`) i wspólną warstwę tokenów CSS w `packages/ui/src/styles/quasar-surfaces.css` oraz `utd-admin-bar.scss`, bez osobnego ADR-a zastępującego zapisy stylistyczne z ADR-0015.

## Decyzja

Przyjmujemy aktualny system wizualny z `packages/ui/src/quasar-brand.ts`, `packages/ui/src/styles/quasar-surfaces.css` i `AGENTS.md` § 8.3 jako obowiązujący standard stylizacji obu frontendów (`apps/web` i `apps/admin`), korygując w tym zakresie pkt 4–5 z ADR-0015 (sam wybór Quasara 2.x z ADR-0015 pozostaje w mocy):

1. **Paleta:** `primary #34474D`, `secondary #1A1A00`, `background #D2D1CB`, `surface #D9D8D2`, `text #171A1B` + tokeny pomocnicze CSS (`--q-*`). Zero twardych heksów w komponentach `.vue`.
2. **Geometria:** zaokrąglenia `12–16 px` na kartach, przyciskach, polach i dialogach (zamiast `border-radius: 0` w `quasar-variables.sass`).
3. **Warstwa CSS:** wspólne style bazowe i tryb ciemny żyją wyłącznie w `packages/ui/src/styles/quasar-surfaces.css` oraz klasach `utd-*`; w samych widokach `.vue` dopuszczalne są tylko krótkie `<style scoped>` oparte na tokenach.

## Konsekwencje

### Pozytywne

- Zlikwidowanie rozjazdu między zamrożonym ADR-0015 a `AGENTS.md` § 8.3 oraz produkcyjnym CSS.
- Jedno źródło prawdy dla jasnego i ciemnego motywu w obu aplikacjach.

### Negatywne / koszty

- Konieczność utrzymania 2200+ linii wspólnego CSS w `quasar-surfaces.css` przy aktualizacjach Quasara.

### Neutralne

- Wybór Quasara jako biblioteki komponentów (`ADR-0015` / `ADR-0067`) pozostaje niezmieniony.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Powrót w kodzie do `#35444C`, `0px` i usunięcie `quasar-surfaces.css` | Cofnęłoby cały system designu zatwierdzony w `docs/reference/design-ordynariat-portal.md` i tryb ciemny |
| Ciche dopisanie nowej palety do treści ADR-0015 | Narusza zasadę niezmienności zatwierdzonych ADR-ów (`docs/adr/README.md`) |

## Powiązane

- Issues: #498, #474
- Dokumentacja: `AGENTS.md` § 8.3, `docs/reference/design-ordynariat-portal.md`
