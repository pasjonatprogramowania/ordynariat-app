# S-12 — Input hardening: CSV, SSRF, log-export i drobne

- **Severity:** MEDIUM
- **Priorytet:** P2
- **Warstwa:** api, admin, infra
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `admin`, `infra`, `P2`

## Problem

1. **CSV injection:** `escapeCell` nie neutralizuje komórek zaczynających się
   od `=`, `+`, `-`, `@`; eksport uczestników/zgód może uruchomić formułę w
   Excelu.
2. **Blind SSRF:** `push_subscriptions.endpoint` przyjmuje dowolny URL;
   uprzywilejowany push-worker wysyła POST pod ten adres.
3. **GET `log-export`** dopisuje wpis do rejestru i przyjmuje `count`/`details`
   od klienta — zaśmiecanie/fałszowanie audytu RODO.
4. **`PB_RATE_LIMITS_DISABLED=1`** wyłącza limiter IP bez bramki `APP_ENV`.
5. **Admin build fallback** `http://localhost:8090` przy braku `VITE_PB_URL` —
   możliwość wysłania OTP do lokalnego procesu.
6. **Gitleaks allowlist** obejmuje całe `docs/**` i `apps/api/seed/**`.
7. **Obrazy bazowe** Caddy/nginx bez digestów, macierz Trivy tylko
   `alpine:3.22`, brak `cap_drop`/`read_only`.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/admin/src/utils/csv.ts:13-17` | brak neutralizacji formuł |
| `apps/api/migrations/1751000300_userdata.js:141` | endpoint bez walidacji |
| `apps/push-worker/src/index.mjs:82-88` | POST pod endpoint |
| `apps/api/hooks/accessLog.pb.js:289-353` | GET zmienia stan |
| `apps/api/hooks/settings.pb.js:26-35` | flaga bez `APP_ENV` |
| `apps/admin/src/stores/adminSession.ts:28` | fallback `localhost:8090` |
| `.gitleaks.toml:19-30` | allowlist ścieżek |
| `infra/docker/docker-compose.yml:110` | obrazy bez digestów |

**Pewność:** potwierdzone (kod/konfiguracja); SSRF wymaga testu `web-push`.

## Zakres

- [ ] CSV: prefiks `'` dla `= + - @` i tab/CR; test `=1+1`.
- [ ] Walidacja `push_subscriptions.endpoint`: HTTPS + whitelist dostawców
      push; blokada adresów prywatnych/link-local; walidacja kluczy.
- [ ] `log-export`: POST z ciałem, `Cache-Control: no-store`, `count`/`details`
      liczone serwerowo.
- [ ] `PB_RATE_LIMITS_DISABLED` tylko dla `APP_ENV` z allowlisty; log
      ostrzeżenia.
- [ ] Admin: brak `VITE_PB_URL` w produkcji = błąd (jak web).
- [ ] Gitleaks: zawęzić allowlistę do wzorców `example.com`/`zmien-mnie`.
- [ ] Obrazy: digest, wspierane linie, `cap_drop`/`read_only`/`no-new-privileges`,
      Trivy dla realnych obrazów.
- [ ] Testy jednostkowe/konfiguracyjne.

## Kryteria akceptacji

- [ ] CSV nie wykonuje formuł.
- [ ] Endpoint push nie pozwala na SSRF.
- [ ] GET nie zmienia stanu; log-export nie przyjmuje PII od klienta.
- [ ] Limiter nie da się wyłączyć poza dev.
- [ ] Admin bez API URL nie startuje w produkcji.
- [ ] Gitleaks nie przepuszcza sekretów w docs/seed.
- [ ] Obrazy mają digest i hardening.

## Ryzyka

- Whitelist push może zablokować legalne przeglądarki; dostawcy się zmieniają.
- `read_only` może wymagać tmpfs dla nginx/Caddy; testować.
