# AT-02 — Pominięty test E2E nie czerwieni bramki; czat E2EE nie działa w CI

- **Priorytet:** P1
- **Warstwa:** testy, ci, bezpieczeństwo
- **Etykiety:** `faza:6-testy`, `warstwa:jakosc`
- **Powiązane:** #371 (konkretny bug czatu), #338 (audyt nadrzędny)

## Problem

Playwright kończy się kodem 0, gdy test jest pominięty. W CI job E2E jest
zielony mimo że krytyczne scenariusze czatu E2EE w ogóle się nie wykonują.
`chat-e2ee.spec.ts` loguje się przez `/api/ordynariat/demo-login`, a endpoint
powstaje tylko przy `DEMO_LOGIN_ENABLED=true`. Job E2E w CI nie ustawia tej
zmiennej, więc `demoLogin()` zwraca `null`, a kolejne testy robią
`test.skip(!auth, 'demo-login wyłączone poza developmentem (CI)')`.

To nie jest tylko problem jednego pliku: każdy test warunkowany zmienną
środowiskową może po cichu zniknąć z bramki, a raport nadal wygląda na zielony.
Issue #371 opisuje ten sam mechanizm: „W CI scenariusz się nie wykonuje”.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `tests/e2e/chat-e2ee.spec.ts:31-35` | Logowanie przez `POST /api/ordynariat/demo-login`. |
| `tests/e2e/chat-e2ee.spec.ts:225,231,315,321,390,394,448,452,512,516,603,644,799,874,881` | `test.skip(!auth / !adminAuth / !isolated, ...)` — demo-login wyłączone poza developmentem (CI). |
| `tests/e2e/chat-v2.spec.ts:123,361` | Te same skipy przez `tryDemoLogin()` bez fallbacku na OTP — naprawa #395 musi objąć też ten plik. |
| `apps/api/hooks/demoLogin.pb.js:11-18` | Endpoint wymaga jednocześnie allowlisty środowiska, `OTP_TEST_ENDPOINT_ENABLED` i `DEMO_LOGIN_ENABLED=true`. |
| `.github/workflows/ci.yml:315-330` | Job E2E ustawia `APP_ENV=test` i OTP, ale **nie** ustawia `DEMO_LOGIN_ENABLED`. |
| `npx playwright test --list --project=chromium` | 121 testów w 22 plikach; lista nie pokazuje, ile z nich zostanie pominiętych w runtime. |

## Zakres

- [ ] Oznaczyć scenariusze wymagane (co najmniej czat E2EE, logowanie OTP,
      offline, panel admina, bezpieczeństwo) i dodać gate, który **failuje przy
      pominięciu** wymaganego testu (własny reporter albo krok parsujący wynik
      JSON Playwrighta).
- [ ] W środowisku `APP_ENV=test` w CI włączyć `DEMO_LOGIN_ENABLED=true`
      (bramka produkcyjna w hooku zostaje bez zmian) **albo** zastąpić
      demo-login sesją OTP tworzoną przez API w testach.
- [ ] Usunąć `test.skip(!auth, ...)` z wymaganych scenariuszy — brak sesji ma
      być błędem, nie pominięciem.
- [ ] W logu CI pokazywać liczby `passed / failed / skipped` i próg dla
      wymaganych testów.
- [ ] Sprawdzić negatywnie: wyłączyć `DEMO_LOGIN_ENABLED`, uruchomić job,
      potwierdzić czerwony wynik; włączyć z powrotem.

## Kryteria akceptacji

- [ ] Czat E2EE wykonuje się w CI i jego wynik jest widoczny w logu.
- [ ] Job E2E failuje, gdy wymagany scenariusz jest pominięty.
- [ ] Endpoint demo nadal zwraca 404 poza środowiskiem testowym (test
      negatywny z `demo-login.test.mjs` przechodzi).
- [ ] #371 ma potwierdzenie, że scenariusz działa w CI po naprawie.

## Ryzyka

- Włączenie demo-login w CI jest bezpieczne tylko przy zachowaniu obecnych
  trzech warunków; nie przenosić flagi do produkcji.
- Seed kont czatu i limity OTP mogą wydłużyć job; używać sesji API z cache
  (`helpers/auth.ts` już to robi).

## Jak sprawdzić

```powershell
npx playwright test tests/e2e/chat-e2ee.spec.ts --project=chromium --list
rg -n "test.skip\\(!auth" tests/e2e/chat-e2ee.spec.ts
rg -n "DEMO_LOGIN_ENABLED" .github/workflows/ci.yml apps/api/hooks/demoLogin.pb.js
```
