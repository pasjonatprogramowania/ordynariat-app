# ADR-0015: Quasar zamiast Vuetify jako warstwa UI

- **Status:** Zatwierdzony
- **Data:** 2026-10-22
- **Decydenci:** właściciel produktu (pasjonatprogramowania)
- **Dotyczy:** `apps/web`, `apps/admin`, `packages/ui`
- **Zastępuje:** ADR-0004 (Vuetify)

## Kontekst

ADR-0004 wybrał Vuetify jako bibliotekę komponentów. W trakcie realizacji
właściciel produktu zmienił decyzję: cała warstwa UI idzie na **QUASAR v2**
przez oficjalny plugin Vite (`@quasar/vite-plugin`), a styl pochodzi
**wyłącznie z Quasara — zero własnego CSS**. Powody podane przez właściciela:
stylowanie z komponentów zamiast osobnych arkuszy, prosty komponentowy Vue 3,
łatwiejsza modernizacja aplikacji.

## Decyzja

1. Framework UI: **Quasar 2.x** (`quasar`, `@quasar/vite-plugin`,
   `@quasar/extras`, `sass-embedded` do zmiennych SASS).
2. Styl wyłącznie z Quasara (klasy użytkowe, propsy komponentów, zmienne SASS).
   Własne reguły CSS są zakazane; jedyne miejsce wyglądu to
   `quasar-variables.sass` w aplikacji / `packages/ui`.
3. Niezmienniki designu bez zmian: paleta z `docs/reference/design-ordynariat-portal.md`
   (primary #35444C, secondary #1A1A00, background #E6E6E6), font Poppins,
   `border-radius: 0`, klasy pomocnicze z prefiksem `utd-`.
4. Wspólny kontrakt w `packages/ui`: `AppShell`, `EmptyState`, `ChordDiagram`,
   `ordinariatBrand` / `ordinariatDarkBrand`, opcje `notify` i `dialog`,
   stała `quasarSassVariables`.
5. Kolejność bloków SFC: `<script setup>`, `<template>`, `<style>` (pusty lub brak).

## Konsekwencje

- Pozytywne: jeden system wyglądu dla obu aplikacji, brak dryfu styli,
  motyw ciemny i Poppins z jednego miejsca.
- Negatywne: przepisanie widoków z Vuetify na Quasara; `packages/ui`
  przepisane od zera (poprzedni kod pod Vuetify usunięty).
- AGENTS.md §7 (tabela stacku) i §8.3 zaktualizowane do Quasara.

## Rozważone alternatywy

- **Vuetify 4 (ADR-0004)** — odrzucone decyzją właściciela; dodatkowo dwa
  systemy themingu (Vuetify + własne SCSS) groziły dryfem wyglądu między aplikacjami.
- **Ręcznie pisany CSS (stan prototypu `legacy/pielgrzym-vue`)** — odrzucone:
  ~11 kB nieutrzymywalnego CSS, brak spójności dla panelu admina (gęste tabele,
  formularze) i wymogów WCAG 2.1 AA.
- **Tailwind / UnoCSS** — odrzucone: kolejny system klas obok komponentów,
  brak gotowych komponentów aplikacyjnych (QTable, QDialog, QDrawer).
