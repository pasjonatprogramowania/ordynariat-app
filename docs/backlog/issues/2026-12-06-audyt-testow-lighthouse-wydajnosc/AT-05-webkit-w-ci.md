# AT-05 — WebKit/mobile-safari nie działają w CI mimo ADR-0006

- **Priorytet:** P2
- **Warstwa:** testy, ci, web
- **Etykiety:** `faza:6-testy`, `warstwa:jakosc`
- **Powiązane:** #338, AT-02

## Problem

ADR-0006 definiuje E2E jako Playwright na **Chromium + WebKit na mobile**.
W repozytorium są projekty `webkit` i `mobile-safari`, ale CI uruchamia
wyłącznie `--project=chromium` oraz wąski zestaw `--project=pixel-7`
(`mobile.spec.ts`, `smoke.spec.ts`). WebKit i emulacja iPhone'a nie są
uruchamiane nigdzie w automatyzacji.

Komu to szkodzi: użytkownikami są osoby 30–70 lat na telefonach, w tym
iPhone/Safari; aplikacja jest PWA offline. Regresje WebKit (service worker,
safe-area, OTP, CSS) przechodzą przez bramkę niezauważone.

Komentarz w CI mówi, że instalacja zależności WebKit przekracza limit joba.
To wyjaśnia wyłączenie z PR, ale nie zastępuje żadnego przebiegu — nie ma
jobu nocnego ani tygodniowego.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `docs/adr/0006-strategia-testow.md:33` | „Playwright (Chromium + WebKit na mobile)”. |
| `playwright.config.ts:33-42` | Projekty `webkit`, `mobile-safari`, `pixel-7`, `chromium-offline`. |
| `.github/workflows/ci.yml:330-331` | Komentarz: WebKit poza CI z powodu limitu joba. |
| `.github/workflows/ci.yml:390-393` | Tylko `--project=chromium` i `pixel-7` z dwoma plikami. |
| Brak innych workflows | `rg webkit .github/workflows` nie znajduje joba. |

## Zakres

- [ ] Dodać osobny, scheduled job (np. nocny/tygodniowy) z
      `npx playwright install --with-deps webkit` i pełnym lub wskazanym
      zestawem scenariuszy krytycznych: logowanie OTP, offline/PWA, plan,
      czat, mobile.
- [ ] Uruchamiać job także na etykiecie PR `test:webkit` albo przy zmianach
      w `apps/web/src/pwa/**`, `apps/web/src/styles/**`, `index.html`.
- [ ] Publikować trace i zrzuty przy niepowodzeniu (już jest dla chromium).
- [ ] Ustalić politykę flaków: retry tylko w CI, ale z raportem, które testy
      były flaky; nie podnosić limitu bez analizy.
- [ ] Alternatywa wymagająca ADR: świadoma rezygnacja z WebKit i usunięcie
      projektów oraz poprawienie ADR-0006. Nie zostawiać martwej konfiguracji.

## Kryteria akceptacji

- [ ] WebKit uruchamia się automatycznie (scheduled lub label) i wynik jest
      widoczny w Actions.
- [ ] Krytyczne scenariusze na WebKit są zielone albo mają przypisane bugi.
- [ ] ADR-0006 i CI opisują ten sam zakres przeglądarek.
- [ ] `pixel-7` nadal pokrywa layout mobilny w PR (bez regresji czasu).

## Ryzyka

- WebKit na Linuxie bywa wolniejszy i bardziej flaky; dlatego osobny job,
  nie blokada każdego PR.
- Część testów używa CDP (throttling, offline) — na WebKit trzeba je pominąć
  świadomie, nie przez przypadkowy `skip`.

## Jak sprawdzić

```powershell
npx playwright test --list --project=webkit
npx playwright test --project=webkit tests/e2e/login-otp.spec.ts
rg -n "webkit|mobile-safari|--project=" .github/workflows playwright.config.ts docs/adr/0006-strategia-testow.md
```
