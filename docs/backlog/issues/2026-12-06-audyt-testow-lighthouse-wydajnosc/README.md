# Audyt testów, Lighthouse i wydajności — issues do wykonania

> **Status:** issues utworzone na GitHubie: **#393–#399** (AT-01..AT-07).
> **Data audytu:** 2026-12-06
> **Zakres:** bramki CI (unit, integracja, E2E), Lighthouse/PWA, budżety wydajności.
> **Charakter:** read-only; bez zmian w kodzie produktu.
> **Powiązane:** #338 (audyt nadrzędny), #368 (perf), #371 (czat E2E).

## Lista

| ID | Priorytet | Tytuł | Issue |
| --- | --- | --- | --- |
| AT-01 | P1 | CI uruchamia 14 z 53 plików testów integracyjnych | [#394](https://github.com/pasjonatprogramowania/ordynariat-app/issues/394) |
| AT-02 | P1 | Pominięty test E2E nie czerwieni bramki; czat E2EE poza CI | [#395](https://github.com/pasjonatprogramowania/ordynariat-app/issues/395) |
| AT-03 | P1 | Bramka wydajności pokrywa tylko `/plan`; T-16 wyłączony | [#393](https://github.com/pasjonatprogramowania/ordynariat-app/issues/393) |
| AT-04 | P2 | Baseline regresji LCP jest nieosiągalny i nieaktualny | [#396](https://github.com/pasjonatprogramowania/ordynariat-app/issues/396) |
| AT-05 | P2 | WebKit/mobile-safari nie działają w CI mimo ADR-0006 | [#397](https://github.com/pasjonatprogramowania/ordynariat-app/issues/397) |
| AT-06 | P2 | Bramka PWA `check:pwa` nie jest uruchamiana w CI | [#398](https://github.com/pasjonatprogramowania/ordynariat-app/issues/398) |
| AT-07 | P1 | Repozytoria RODO/obecności i transport kluczy E2EE bez testów | [#399](https://github.com/pasjonatprogramowania/ordynariat-app/issues/399) |

## Kolejność

1. **AT-02** — najpierw bramka musi przestać kłamać (skip ≠ sukces).
2. **AT-01** — pełny zestaw integracyjny w CI; chroni RODO i reguły dostępu.
3. **AT-03/AT-04** — jednolita, mierzalna bramka wydajności.
4. **AT-05/AT-06** — pokrycie WebKit i precache.
5. **AT-07** — testy krytycznych repozytoriów `api-client`.

## Wyniki bazowe (2026-12-06)

| Sprawdzenie | Wynik |
| --- | --- |
| `npm run test:coverage` | shared 95,9% linii — bramka OK; całość 69,46% linii, 59,38% funkcji, 58,06% gałęzi. `gdprRepo` 7,69%, `attendanceRepo` 7,69%, `chatKeyTransport` 7,4%. |
| `npx playwright test --list --project=chromium` | 121 testów w 22 plikach. |
| Testy integracyjne | 53 pliki w repo; CI uruchamia 14 (11 PocketBase + 3 DR). |
| `npm run build` + budżet | web start JS **203,2 kB / 250 kB** — OK; admin bez manifestu Vite, więc `check-bundle-size` nie może go zmierzyć. |
| `npm run check:pwa` | OK: precache 131 plików (JS 81, CSS 18, WOFF2 16). |
| Lighthouse `/plan` (5 przebiegów) | LCP **1277 ms**, CLS **0,009**, TBT **67 ms**, start JS 203,2 kB — asercje przeszły. Baseline LCP 2500 ms jest nieaktualny (AT-04). |
| `npm run test:integration` (Windows) | Failuje przy migracjach: `unable to open database file (14)`. To ograniczenie lokalnego runnera; CI działa na Ubuntu. |
| Ostatnie 12 przebiegów CI na `master` | 4 czerwone; logi wskazują `ETIMEDOUT`/`ENETUNREACH` przy pobieraniu npm, nie błędy testów. Nie zaliczono tego jako znaleziska produktowego, ale warto osobno ustabilizować sieć w CI. |

## Czego audyt nie zrobił

- Nie uruchamiał pełnego stosu E2E ani Androida — findings E2E wynikają z
  konfiguracji, kodu skipów i wcześniejszego przebiegu opisanego w #371.
- Nie zmieniał kodu ani progów. Naprawy należą do osobnych PR-ów powiązanych
  z issue; ten dokument jest źródłem treści.

## Odtworzenie

```powershell
npm run test:coverage
npx playwright test --list --project=chromium
(Get-ChildItem tests/integration -Recurse -Filter *.test.mjs).Count
npm run build
node scripts/check-bundle-size.mjs apps/web/dist
npm run check:pwa
npx lhci autorun --config tests/lighthouse/lighthouserc.json
node tests/lighthouse/report.mjs
gh issue view 393 --json title,labels
```
