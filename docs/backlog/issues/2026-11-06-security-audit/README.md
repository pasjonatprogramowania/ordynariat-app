# Audyt bezpieczeństwa — issues do wykonania

> **Status:** szkice gotowe; **NIE utworzono issues na GitHubie**.
> Zgodnie z [AGENTS.md](../../../../AGENTS.md) § 3 każda operacja zapisująca do
> GitHuba wymaga wyraźnej zgody człowieka.
>
> **Data audytu:** 2026-11-06
> **Zakres:** auth/OTP/autoryzacja, web/XSS/CSRF, infra/Android/łańcuch dostaw.
> **Decyzje:** [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md).
> **Charakter:** read-only; bez zmian w kodzie i bez testów penetracyjnych.

## Priorytety

| Priorytet | Znaczenie |
| --- | --- |
| **P0** | Przejęcie konta / danych albo obejście autoryzacji — blokuje produkcję |
| **P1** | Wysokie ryzyko przy realnym użyciu lub wdrożeniu |
| **P2** | Hardening, ryzyko warunkowe |

## Lista

| ID | Severity | Tytuł | Plik |
| --- | --- | --- | --- |
| S-01 | CRITICAL | Testowy endpoint OTP uzależniony tylko od `APP_ENV` | [S-01](S-01-testowy-endpoint-otp.md) |
| S-02 | HIGH | Publiczna rejestracja kont i fałszywa zgoda marketingowa | [S-02](S-02-publiczna-rejestracja.md) |
| S-03 | HIGH | Stored XSS przez `file_url` i `map_points.icon` | [S-03](S-03-stored-xss.md) |
| S-04 | HIGH | Szkice dokumentów widoczne dla pielgrzymów | [S-04](S-04-szkice-dokumentow.md) |
| S-05 | HIGH | RODO/security events czytelne cross-tenant | [S-05](S-05-rodo-cross-tenant.md) |
| S-06 | HIGH | Usuwanie konta omija dwuetapowy proces | [S-06](S-06-usuwanie-konta.md) |
| S-07 | HIGH | Brak serwerowego unieważnienia sesji | [S-07](S-07-uniewaznianie-sesji.md) |
| S-08 | HIGH | Backupy jawne i bez offsite | [S-08](S-08-backup-szyfrowanie.md) |
| S-09 | HIGH | Staging wystawia PB na 8091; worker jako superuser | [S-09](S-09-staging-port-superuser.md) |
| S-10 | HIGH | Wstrzyknięcie tagu w deploy, Trivy po push, akcje na tagach | [S-10](S-10-lancuch-dostaw.md) |
| S-11 | MEDIUM | Wyścig limitów OTP, lockout ofiary, monitoring nieosiągalny | [S-11](S-11-limity-otp.md) |
| S-12 | MEDIUM | CSV injection, SSRF push, GET log-export i drobne hardeningi | [S-12](S-12-input-hardening.md) |

## Kolejność

1. S-01 — natychmiast, przed jakimkolwiek publicznym wdrożeniem.
2. S-02, S-05, S-06, S-07 — przed pierwszym realnym użytkownikiem.
3. S-03, S-04 — przed publikacją treści/dokumentów.
4. S-08, S-09, S-10 — przed produkcją i backupem.
5. S-11, S-12 — hardening.

## Polecenia (po zgodzie)

```bash
gh issue create --title "fix(api): drugа bramka dla testowego OTP" \
  --body-file docs/backlog/issues/2026-11-06-security-audit/S-01-testowy-endpoint-otp.md \
  --label "security,api,P0"

gh issue create --title "fix(api): wyłącz publiczną rejestrację users" \
  --body-file docs/backlog/issues/2026-11-06-security-audit/S-02-publiczna-rejestracja.md \
  --label "security,api,P1"
```

Analogicznie dla pozostałych plików; nie uruchamiaj bez zgody.
