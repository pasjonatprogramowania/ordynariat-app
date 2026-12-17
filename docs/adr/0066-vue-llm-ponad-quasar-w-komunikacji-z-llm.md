# ADR-0066: vue-llm ponad Quasarem w komunikacji z modelami językowymi

- **Status:** Zastąpiony przez ADR-0103
- **Data:** 2026-12-05
- **Decydenci:** właściciel produktu (pasjonatprogramowania) — zatwierdzenie przez merge PR
- **Dotyczy:** [ADR-0015](0015-quasar-zamiast-vuetify.md) (zakres wyjątku), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) (UI asystenta), `apps/web/src/features/assistant/`, `packages/ui`
- **Uzupełnia:** ADR-0015 dla interfejsów komunikacji z LLM. Reszta ADR-0015 bez zmian.

Dokumentacja biblioteki: https://vue-llm.js.org/

## Kontekst

ADR-0015 wybrał Quasar jako jedyną warstwę UI. ADR-0064 (część 1 asystenta) przyjął `vue-llm` tylko jako
logikę (`useChat`, provider, storage), a komponenty rysowaliśmy sami z Quasara i własnych dymków.

Przy budowie pełnego interfejsu czatu okazało się, że `vue-llm` dostarcza gotowe, sprawdzone elementy
dla treści modeli, których nie warto odtwarzać:

- `StreamMarkdown` — Markdown strumieniowany, z blokami kodu, linkami i kursorem; oparty o własny
  `renderMarkdown`, który escapuje HTML i usuwa linki `javascript:`;
- `MessageParts` — części wiadomości (tekst, rozumowanie, pliki, źródła) w jednym miejscu;
- composable'y interakcji: `useAutoScroll` (nie wyrywa widoku, gdy użytkownik czyta wyżej) i
  `usePromptInput` (Enter wysyła, Shift+Enter nowa linia, auto-wzrost pola, załączniki, IME).

Komponenty mają zerowe zależności poza `vue` i nie wnoszą Tailwinda ani reka-ui (w odróżnieniu od
gotowego czatu `vue-llm` przez shadcn-vue). Ich markup używa klas `vue-llm-*` bez stylów w JS.

## Decyzja

1. **Dla treści komunikacji z LLM** (renderowanie wiadomości, Markdown, części, interakcje pola
   i przewijania) pierwszeństwo ma `vue-llm`: `vue-llm/components` (`StreamMarkdown`, `MessageParts`)
   oraz composable'y `useAutoScroll`, `usePromptInput`, `useChat`.
2. **Reszta UI zostaje na Quasarze** (ADR-0015): przyciski, pola formularzy, bannery, układ strony,
   dialogi, tokeny kolorów i typografii, tryb ciemny.
3. **Stylowanie:** klasy `vue-llm-*` stylujemy własnym CSS w `packages/ui`, używając tokenów motywu
   Quasara (zero heksów w komponentach). **Nie** importujemy `vue-llm/style.css` ani Tailwinda.
4. **Bezpieczeństwo treści modelu (warunek wdrożenia):** `StreamMarkdown` wstawia HTML przez
   `innerHTML`. Dopuszczamy go wyłącznie dla wyjścia `renderMarkdown` z `vue-llm`. Przed użyciem
   w produkcji wymagany jest test w `tests/unit/` z ładunkami XSS (surowy `<img onerror>`,
   `<script>`, `[x](javascript:…)`, `![x](javascript:…)`) sprawdzający, że nic nie trafia do DOM jako
   kod. Nagłówki CSP (`scripts/csp.mjs`, `infra/caddy/Caddyfile`) pozostają bez `unsafe-inline`.
5. **Zakres:** dotyczy wyłącznie widoków komunikacji z LLM (asystent AI, przyszłe narzędzia i
   Generative UI). Czat pielgrzymki i komunikacja grup pozostają bez zmian.

## Konsekwencje

### Pozytywne
- Mniej własnego kodu do utrzymania przy Markdownie, strumieniowaniu i przewijaniu.
- Gotowe punkty rozbudowy: wywołania narzędzi, załączniki i części wiadomości bez zmiany widoku.

### Negatywne / koszty
- Dwa systemy komponentów w aplikacji: Quasar dla chrome, `vue-llm` dla treści modelu. Granica jest
  opisana w pkt 1–2 i trzeba jej pilnować w review.
- Nowy wektor XSS (`innerHTML`). Łagodzony testem z pkt 4, ale nie usunięty.
- Znany drobny błąd renderera: po usunięciu linku `javascript:` zostaje zamykający `)`
  (`[klik](javascript:…)` → `klik)`). Nie jest to luka; zgłaszamy do `vue-llm` albo poprawiamy w wrapperze.
- `AGENTS.md` §7 („styl tylko z Quasara") i §8.1 wymagają dopisania wyjątku. To osobna zmiana
  dokumentacji po zatwierdzeniu tego ADR.

### Neutralne
- Wersja `vue-llm` przypięta w `package.json` (1.11.0). Aktualizacja wymaga przeglądu tego ADR.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko Quasar, własny Markdown i dymki | Odtwarzamy strumieniowany Markdown i przewijanie, które już istnieją w bibliotece, z większym ryzykiem błędów. |
| Gotowy czat `vue-llm` (shadcn-vue) | Tailwind i reka-ui — drugi system stylów (sprzeczne z ADR-0015 w całości). |
| Markdown z zewnętrznej biblioteki (np. marked + DOMPurify) | Nowa zależność przy istniejącym, testowalnym rendererze `vue-llm`; decyzja o XSS i tak wymaga testu. |

## Powiązane
- [ADR-0015](0015-quasar-zamiast-vuetify.md) — Quasar jako warstwa UI (ten ADR jest jego wyjątkiem dla LLM)
- [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md) — asystent AI, część 1 UI
- https://vue-llm.js.org/
