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

## Feature Map

Przepływy krytyczne; po zmianie w obszarze przejdź jego wiersz. Selektory bez cudzysłowu `data-testid` to CSS, rola lub etykieta, tak jak w `tests/e2e/`. Trasy panelu mają przedrostek `/admin`.

<!-- prettier-ignore -->
| Flow | Route/screen | Selectors (data-testid) | Expected outcome |
| --- | --- | --- | --- |
| Logowanie OTP | `/logowanie`, `/logowanie/kod` | `login-email-input`, `login-submit`, `otp-code-input`, `otp-verify`, `otp-resend` | Dobry kod loguje; zły zostaje na `/logowanie/kod`; reload nie gubi odliczania |
| Gość i strażnik tras | `/plan`, `/logowanie`, `/modlitwy` | `login-email-input`, link „Kontynuuj bez logowania” | Gość z `/plan` trafia na logowanie, a linkiem na `/modlitwy` |
| Plan i wydarzenie | `/plan`, `/plan/:slug` | `plan-title`, `plan-awaiting-assignment`, `plan-empty`, `plan-error`, `event-image` | Zalogowany widzi plan albo pusty stan, bez `plan-error`; wydarzenie ze zdjęciem je widzi |
| Śpiewnik | `/spiewnik`, `/spiewnik/:slug` | `a.q-item[href^="/spiewnik/"]`, `button.utd-chord`, przycisk „Udostępnij” | Pieśń się otwiera, kliknięcie akordu zmienia tonację, udostępnianie daje link |
| Modlitwy | `/modlitwy`, `/modlitwy/:slug` | `a.q-item[href^="/modlitwy/"]`, nagłówek z tytułem | Modlitwa się otwiera; raz otwarta działa offline |
| Praca offline | `/plan`, `/spiewnik` | `network-offline-text`, `network-status-bar` | Po reloadzie offline treść z cache i komunikat; po powrocie sieci pasek znika |
| Mapa | `/mapa` | `map-canvas`, `map-list`, `map-toggle-panel`, `map-toggle-map`, `map-search` | Mapa i lista widoczne, przełączniki ukrywają i pokazują, bez poziomego scrolla |
| Czat | `/chat`, `/chat/:roomId` | `chat-room-{roomId}`, `chat-composer-input`, `chat-send-btn`, `chat-msg-state`, `chat-msg-retry`, `chat-e2ee-note` | Wiadomość wysłana; offline czeka, nieudaną można ponowić |
| Msza na żywo | `/msza` | `live-mass-status`, `live-mass-listen`, `live-mass-login` | Gość widzi wejście do logowania; bez transmisji brak przycisku; na żywo można słuchać |
| Logowanie panelu | `/admin/logowanie`, `/admin/logowanie/kod` | `admin-login-email`, `admin-login-submit`, `admin-otp-code`, `admin-otp-verify`, `admin-shell` | Organizator po kodzie widzi powłokę panelu |
| Plan w panelu | `/admin/plan` | `admin-plan-day-{n}`, `admin-plan-add-event`, `admin-event-form`, przycisk „Zapisz”, `admin-plan-publish` | Zapis daje 200 i wydarzenie w dniu; w trybie podglądu brak dodawania i publikacji |
| Uczestnicy pielgrzymki | `/admin/pielgrzymki/:id/uczestnicy` | `admin-context-name`, `admin-participants-table`, `admin-participants-search`, `admin-row-{id}` | Widoczna nazwa pielgrzymki; wyszukiwanie zawęża wiersze |

## CI mirror

Jeden wiersz na job z `.github/workflows/*`. „exit 0” = kod wyjścia 0. „—” = nie uruchamiaj lokalnie. `PB_BIN` = ścieżka do PocketBase 0.40.5; `COMPOSE` = `docker compose -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.override.yml -f infra/docker/docker-compose.e2e.yml`.

### Stos E2E (izolowany)

Projekt `ordynariat-e2e`: porty 18080/18090/18000, własne wolumeny, obrazy `:e2e`. Nie przepisuj portów z `env` joba (8080/8090 to stos deweloperski). Zmienne ustaw w osobnej powłoce; zajęty port 18xxx = stoi już inny stos E2E.

```powershell
$env:IMAGE_TAG='ci'; $env:APP_ENV='test'; $env:APP_ADDRESS='http://localhost'; $env:VITE_PB_URL='http://localhost:18080'
$env:PB_ADMIN_EMAIL='ci@example.com'; $env:PB_ADMIN_PASSWORD='ci-not-a-secret'
$env:PB_MEDIA_WORKER_EMAIL='media-worker@example.com'; $env:PB_MEDIA_WORKER_PASSWORD='ci-media-worker-not-a-secret'
$env:SEED_ON_START='true'; $env:OTP_TEST_ENDPOINT_ENABLED='true'; $env:DEMO_LOGIN_ENABLED='true'
$env:PB_RATE_LIMITS_DISABLED='1'; $env:OTP_MAX_PER_HOUR='1000'; $env:MODELS_SYNC_ENABLED='false'
$env:PB_MEM_LIMIT='1024m'; $env:GOMEMLIMIT='768MiB'; $env:SMTP_HOST='127.0.0.1'; $env:SMTP_PORT='1025'; $env:SMTP_TLS='false'
$env:PB_URL='http://localhost:18090'; $env:E2E_BASE_URL='http://localhost:18080'; $env:E2E_ICECAST_URL='http://127.0.0.1:18000'; $env:E2E_ADMIN_EMAIL='e2e-admin@example.com'
```

<!-- prettier-ignore -->
| Job | Local command | Expected output |
| --- | --- | --- |
| `ci` / `changes` | — (klasyfikuje zmiany; same `docs/` i `*.md`, poza `docs/architecture/api.md`, pomijają joby Docker, integracji, E2E, Androida i Lighthouse) | — |
| `ci` / `docs` | `npm run docs:check && node scripts/extract-api-examples.mjs && git diff --exit-code -- tests/integration/docs/generated-examples.json && npx vitest run --config vitest.docs.config.ts && node --test "tests/unit/**/*.test.mjs"` | exit 0, `fail 0` |
| `ci` / `api-docs` | `node --test tests/integration/docs/api-examples.test.mjs` (`PB_BIN`) | `fail 0` i `skipped 0` (bez PocketBase test się pomija z kodem 0) |
| `ci` / `lint` | `npm run lint && npm run format:check` | exit 0 |
| `ci` / `typecheck` | `npm run typecheck` | exit 0 |
| `ci` / `test` | `npm run test:coverage && npm run test:unit && npm run content:validate` (ffmpeg) | exit 0, pokrycie nad progiem 70% |
| `ci` / `quality` | `node scripts/check-migrations.mjs && node scripts/check-logs.mjs && node scripts/dump-rules.mjs --check && node scripts/check-secrets.mjs && node scripts/check-seeds.mjs && node scripts/check-audit-exceptions.mjs && node scripts/check-incident-register.mjs && node scripts/check-migration-compat.mjs` (`PB_BIN`) | exit 0; wymaga braku `.env` w korzeniu (`check-secrets`) |
| `ci` / `build` | `npm run build && npm run check:pwa && node scripts/check-bundle-size.mjs apps/web/dist` | exit 0, initial JS w budżecie |
| `ci` / `android-build` `[LEGACY]` | `$env:VITE_PB_URL='http://10.0.2.2:8080'; $env:VITE_DEMO_ACCOUNTS='true'; node scripts/check-ports.mjs && npm run mobile:artifact && node scripts/check-mobile-artifact.mjs src-cordova/www` | exit 0 (porty deweloperskie wolne; osobna powłoka, bo zmienne zostają) |
| `ci` / `docker` | [stos E2E](#stos-e2e-izolowany): `COMPOSE build` | exit 0 |
| `ci` / `integration-shards` | `npm run test:integration && node --test tests/integration/backup.test.mjs tests/integration/backup-encryption.test.mjs tests/integration/monitoring.test.mjs` (`PB_BIN`) | exit 0 |
| `ci` / `integration` | — (podsumowanie shardów) | — |
| `ci` / `e2e-shards` | [stos E2E](#stos-e2e-izolowany): `COMPOSE up -d --build`, `node apps/api/seed/seed.mjs`, konto admina jak w kroku joba, `npx playwright test --project=chromium`, wiersz `e2e`, potem `npx playwright test --project=pixel-7 tests/e2e/mobile.spec.ts tests/e2e/smoke.spec.ts`; na koniec `COMPOSE down -v` | `passed`, bez `failed` |
| `ci` / `e2e` | `node scripts/check-e2e-required.mjs test-results/playwright.json` (przed pixel-7, który nadpisuje raport) | exit 0, wymagane scenariusze wykonane |
| `ci` / `lighthouse` | `npm run build && npm run ci:lighthouse && node tests/lighthouse/report.mjs` | exit 0, progi i brak regresji LCP |
| `ci` / `commits` | `npx commitlint --from origin/master --to HEAD --verbose` | 0 problems |
| `security` / `npm-audit` | `npm run security:audit` | exit 0, brak high/critical |
| `security` / `licenses` | `npx --yes license-checker@25.0.1 --production --excludePrivatePackages --onlyAllow "MIT;Apache-2.0;BSD;BSD-2-Clause;BSD-3-Clause;ISC;OFL;OFL-1.1"` (plus `--excludePackages` z workflow) | exit 0 |
| `security` / `images` | `trivy image --severity CRITICAL,HIGH --ignore-unfixed <obraz z macierzy joba>` | 0 CRITICAL |
| `security` / `nginx-runtime` | `docker build --target nginx-base -f infra/docker/web.Dockerfile -t ordynariat-nginx-base:ci .`, potem `trivy image` jak wyżej | 0 CRITICAL |
| `security` / `node-build` | `docker build --target node-base -f infra/docker/web.Dockerfile -t ordynariat-node-base:ci .`, potem `trivy image` jak wyżej | 0 CRITICAL |
| `security` / `repo-config` | `trivy fs --scanners vuln,misconfig --skip-dirs legacy --skip-files package-lock.json --severity CRITICAL,HIGH .` | 0 CRITICAL, 0 misconfigurations |
| `security` / `semgrep` | `bash scripts/ci/semgrep.sh` (Git Bash + Docker; skanuje indeks Git) | exit 0, `0 findings` |
| `security` / `codeql` | — (tylko GitHub, poza PR) | — |
| `security` / `secrets` | `gitleaks detect --config .gitleaks.toml` | `no leaks found` |
| `e2e-webkit` / `e2e-webkit` | stos jak w `e2e-shards`, `npx playwright test --project=webkit --project=mobile-safari` na specach z workflow (cron albo etykieta `test:webkit`) | `passed`, bez `failed` |
| `broadcaster` / `check` | w `apps/broadcaster`: `cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --all-targets --locked && cargo build --release --locked` | exit 0 |
| `broadcaster` / `desktop` | w `apps/broadcaster-desktop/src-tauri`: `cargo fmt --check && cargo clippy --all-targets --locked -- -D warnings && cargo test --all-targets --locked` | exit 0 |
| `broadcaster` / `macos-app` | — (tylko macOS; budowa paczki i `scripts/ci/check-macos-app.sh`) | `OK …/Nadawca.app` |
| `broadcaster-macos-models` / `real-engines` | w `apps/broadcaster`: `$env:REAL_ENGINES_DIR='<katalog na 5 GB modeli>'; $env:REAL_ENGINES_SPEECH='<mowa.pcm>'; cargo test --release --locked --test real_engines -- --ignored --nocapture` (na macOS także `WHISPER_SERVER`; CI: raz z `REAL_ENGINES_CPU=1`, raz z `REAL_ENGINES_ANSWERS_ONLY=1`) | `1 passed` |
| `broadcaster` / `deny` | w `apps/broadcaster`: `cargo deny check licenses advisories bans sources` | exit 0 |
| `broadcaster-desktop-release` / `release` | — (publikuje prerelease po merge, AGENTS.md § 4.4) | — |
| `broadcaster-desktop-release` / `update-manifest` | — (publikacja) | — |
| `android-emulator` / `android-emulator` `[LEGACY]` | — (ręcznie, `workflow_dispatch`) | — |
| `release` / `build-and-push` | — (tag `v*`, publikuje obrazy) | — |
| `release` / `android-release` `[LEGACY]` | — (tag `v*`) | — |
| `deploy` / `gate` | — (wdrożenie) | — |
| `deploy` / `deploy` | — (wdrożenie po SSH) | — |
| `deploy` / `notify` | — (powiadomienie) | — |
| `deploy-drill` / `drill` | — (tylko CI lub maszyna jednorazowa: podmienia obrazy `:local`, wypycha do rejestru na :5000) | — |
| `load-test` / `load-test` | — (ręcznie: k6 na stosie E2E) | — |
| `cleanup-images` / `cleanup` | — (kasuje stare obrazy) | — |
| `pocketbase-watch` / `watch` | — (cron) | — |

## Gotchas

- `.claude/skills/verify/SKILL.md` to kopia tego pliku (test `tests/unit/skill-copies.test.mjs`): po edycji skopiuj.

- Testy `NewsView` nie mogą zależeć od `VITE_PB_URL` z lokalnego `.env` (`3949ccd`).
- `QDialog` teleportuje do `document.body` — w testach komponentów używaj `document.body.querySelector`.
- `retries: 1` w `playwright.config.ts` służy wyłącznie atrapie mailera OTP w CI; zakaz `sleep`/`waitForTimeout` i `test.skip`.
- Limit: max 3 nieudane rundy poprawek → stop i eskalacja do człowieka z surowymi logami.
