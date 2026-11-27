---
name: verify
description: 'Run cheap checks and E2E smoke verification for ordynariat-app before commit or PR.'
---

# Verify

## Cheap checks (zawsze najpierw)

```powershell
npm run lint && npm run format:check && npm run typecheck && npm run test && npm run build
```

Dodatkowo, zależnie od zmienionych plików:

- Dokumentacja (`docs/`, `AGENTS.md`): `npm run docs:check`
- Migracje (`apps/api/migrations/`): `npm run check:migration-compat`
- PWA / bundle (`apps/web`): `npm run check:pwa && node scripts/check-bundle-size.mjs apps/web/dist`

## Realny flow E2E (unit testy nie wystarczą)

- **Szybki smoke UI lokalnie (Vite):**

  ```powershell
  $env:E2E_DEV_SERVER='1'; npx playwright test tests/e2e/smoke.spec.ts -g "strona główna|/plan|deep-link" --project=chromium
  ```

  `/healthz` i realny routing `/admin/` obsługuje Caddy (`:8080`), więc pełny `smoke.spec.ts` wymaga stosu z Caddy (`npm run docker:up`). Przy zmianach mobilnych uruchom też `--project=pixel-7`.

- **Pełny stos (Docker + PocketBase + Caddy na `:8080`):**

  ```powershell
  npm run docker:up
  npm run test:e2e
  ```

  Lub celowany spec z `tests/e2e/` (np. `login-otp.spec.ts`, `offline.spec.ts`, `chat-v2.spec.ts`, `admin-participants.spec.ts`); dla API i reguł dostępu: `npm run test:integration`.

- **Android E2E:**

  ```powershell
  android emulator list
  android emulator start <avd>
  adb install -r src-cordova/platforms/android/app/build/outputs/apk/debug/app-debug.apk
  android layout --device <serial> --pretty
  android screen capture --device <serial> --output scratch/android.png
  adb logcat -d -s chromium:E Console:E AndroidRuntime:E
  ```

  Gdy serwer MCP `artemis` jest aktywny, preferuj `artemis__mobile_*`.

- **Wymagany dowód:** dokładne komendy, surowy fragment wyjścia (exit code, liczba testów), a przy błędzie trace lub screenshot z `test-results/`.

## Gotchas

- Testy `NewsView` nie mogą zależeć od `VITE_PB_URL` z lokalnego `.env` (`3949ccd`).
- `QDialog` teleportuje do `document.body` — w testach komponentów używaj `document.body.querySelector`.
- `retries: 1` w `playwright.config.ts` służy wyłącznie atrapie mailera OTP w CI; zakaz `sleep`/`waitForTimeout` i `test.skip`.
- Limit: max 3 nieudane rundy poprawek → stop i eskalacja do człowieka z surowymi logami.
