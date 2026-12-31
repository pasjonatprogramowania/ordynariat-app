# ADR-0165: Składnia aplikacji pielgrzyma zrozumiała dla Safari 15

- **Status:** Zatwierdzony
- **Data:** 2026-12-31
- **Decydenci:** właściciel produktu
- **Dotyczy:** `apps/web/vite.config.ts` (`build.target`), `scripts/check-bundle-size.mjs`,
  [ADR-0039](0039-macierz-wsparcia-przegladarek.md)

## Kontekst

Pielgrzymi mają po 30–70 lat i często starsze telefony. iPhone 6s, 7 i SE (1. generacji)
zatrzymały się na iOS 15 i nie dostaną nowszego Safari.

Budowanie z `target: 'es2022'` zostawia bloki `static {}` w klasach. Safari zna je dopiero od 16.4.
Plik z nieznaną składnią przeglądarka odrzuca w całości. W paczkach jest dziś jeden taki plik,
biblioteka animacji (ADR-0113). Importuje go dolne menu, plan, aktualności, śpiewnik, nagrania,
tryb jazdy i czat, więc na starszym iPhonie nie wczyta się żaden z tych elementów.

## Decyzja

Przyjmujemy `build.target: ['es2022', 'safari15']` w `apps/web`. Vite zamienia nowszą składnię,
także w bibliotekach, na zapis znany Safari 15.

`scripts/check-bundle-size.mjs`, uruchamiany w CI po zbudowaniu, zgłasza błąd, gdy w paczkach
zostanie blok `static {}`.

**Oficjalna macierz wsparcia się nie zmienia:** nadal obowiązuje Safari 17.2 z ADR-0039.
Starsze Safari działa na tyle, na ile się da, bez gwarancji.

## Konsekwencje

### Pozytywne

- Dolne menu i ekrany z animacjami wczytują się także w Safari 15 i 16.
- Aktualizacja biblioteki nie przywróci tego błędu po cichu, bo zatrzyma ją CI.

### Negatywne / koszty

- Start aplikacji rośnie o 0,3 kB gzip (z 236,2 do 236,5 kB przy budżecie 275 kB).
- Zamiana dotyczy składni, a nie brakujących funkcji przeglądarki. Quasar jest budowany
  dla Safari 17.2, więc pojedyncze elementy mogą działać lub wyglądać gorzej.
  Przykład: kolory z `color-mix()` Safari zna od 16.2.
- Nie mamy testów na prawdziwym iOS 15.

### Neutralne

- Panel organizatora (`apps/admin`) zostaje bez zmian.
- Wyrażeń regularnych „wstecz” (`(?<=…)`) budowanie nie naprawia: plik się wczyta, ale samo
  wyrażenie zgłosi błąd. Blokuje je reguła ESLint `ordynariat/no-regex-lookbehind`
  ([PR 1018](https://github.com/pasjonatprogramowania/ordynariat-app/pull/1018)).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić `es2022` | Starszy iPhone traci dolne menu, a koszt poprawki to 0,3 kB. |
| `safari16` | Nie obejmuje telefonów zatrzymanych na iOS 15, a oszczędza tylko 0,4 kB. |
| `@vitejs/plugin-legacy` | Nowa zależność i drugi komplet paczek dla przeglądarek poza macierzą. |
| Usunąć animacje z dolnego menu | Zmienia wygląd wszystkim, a pozostałe ekrany nadal by się nie wczytały. |

## Powiązane

- [ADR-0039](0039-macierz-wsparcia-przegladarek.md) — macierz wsparcia przeglądarek
- [ADR-0094](0094-budzet-initial-js-275-kb.md) — budżet initial JS
- [ADR-0113](0113-animacje-motion-v-prefers-reduced-motion.md) — animacje `motion-v`
- Zasady pracy agentów: [`AGENTS.md`](../../AGENTS.md)
