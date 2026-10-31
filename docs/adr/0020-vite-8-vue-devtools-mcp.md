# ADR-0020: Vite 8 i Vue DevTools MCP w środowisku developerskim

- **Status:** Zatwierdzony
- **Data:** 2026-10-31
- **Decydenci:** właściciel produktu (zgoda w rozmowie), agent implementujący
- **Dotyczy:** `apps/web/vite.config.ts`, `apps/admin/vite.config.ts`, `opencode.json`

## Kontekst

Aplikacje korzystały z Vite 7.3. Oficjalny agent MCP Vue DevTools
(`@vue/devtools-agent connect`) wymaga Vite 8.3+, `@vitejs/devtools` i
`vite-plugin-vue-devtools` v9. Bez tego agent nie widzi drzewa komponentów,
Pinia, routera ani stanu aplikacji podczas debugowania.

Właściciel produktu wyraził zgodę na upgrade w tej rozmowie. Bezpieczeństwo
produkcyjne: DevTools działa wyłącznie w trybie `serve`, nie trafia do builda.

## Decyzja

Przyjmujemy Vite 8.3+ w `apps/web` i `apps/admin`, dodajemy
`@vitejs/devtools` oraz `vite-plugin-vue-devtools@9.0.0-rc.2`, a w configach
ustawiamy `devtools: { apply: 'serve' }`. MCP `vue-devtools` jest rejestrowany
w projektowym `opencode.json` jako `npx -y @vue/devtools-agent connect`.

## Konsekwencje

### Pozytywne

- Agent może czytać drzewo komponentów, store'y Pinia i routing przez MCP.
- Ten sam Vite we wszystkich aplikacjach; build produkcyjny bez DevTools.
- Aktualizacja zgodna z wymaganiami oficjalnego pluginu.

### Negatywne / koszty

- `vite-plugin-vue-devtools` jest w wersji RC — możliwe regresje przy kolejnych
  wydaniach; pinujemy wersję.
- Vite 8 to skok minor/major względem 7; wymaga pilnowania zgodności
  `@quasar/vite-plugin` przy przyszłych aktualizacjach Quasara.
- DevTools MCP czyta stan aplikacji (w tym dane prywatne) — używamy tylko
  lokalnie, w trybie developerskim.
