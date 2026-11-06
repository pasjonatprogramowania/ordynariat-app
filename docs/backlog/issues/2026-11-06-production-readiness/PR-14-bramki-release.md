# PR-14 — Bramki release, backup offsite, cron, smoke, Android

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** infra, ci
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `infra`, `ci`, `release`, `P1`

## Problem

Zbiór blokad wydania:

1. Deploy na każdy tag `v*` bez bramki CI, concurrency i weryfikacji commita.
2. Trivy skanuje obraz **po** pushu; podatny obraz już jest w rejestrze.
3. Automatyczny rollback w `deploy.sh` omija kontrolę migracji i może
   zostawić `.env` niezgodny z kontenerami.
4. Brak kopii offsite; dokumentacja obiecuje magazyn zewnętrzny.
5. Brak cron/systemd dla backup/retention/healthcheck; monitoring tylko
   lokalny.
6. Deploy wymaga nieudokumentowanych prerekwizytów (sqlite3, age, dostęp do
   `/var/lib/docker/volumes/pb_data`, `docker login ghcr.io`).
7. Testy backup/restore/monitoring nie są w CI.
8. Smoke produkcyjny wysyła prawdziwy OTP i zależy od SMTP — awaria poczty
   cofa zdrowe wdrożenie.
9. Android nie ma procesu release (tylko debug, cleartext, versionCode 1).

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `.github/workflows/deploy.yml:6-31,67` | tag bez bramki/concurrency, SSH |
| `.github/workflows/release.yml:56-78` | push przed Trivy |
| `infra/scripts/deploy.sh:156-171` | rollback bez compat |
| `infra/scripts/backup.sh:15` | tylko lokalny dest |
| `docs/architecture/operacje.md:379-384` | cron opisany, brak plików |
| `infra/scripts/smoke.sh:112-129` | mutujący OTP |
| `.github/workflows/ci.yml:221-237` | brak testów DR |
| `src-cordova/config.xml:4-5,32,78-84` | debug/cleartext |

**Pewność:** potwierdzone (kod/workflow); część wymaga testu na hoście.

## Zakres

- [x] Deploy: wymagać zielonego CI dla SHA, `concurrency`, environment
      protection, powiadomienie o wyniku.
- [x] Release: build → skan → push; tagi immutable; deploy czeka na skan.
- [x] Rollback: wspólna ścieżka z `check-migration-compat`, spójny `IMAGE_TAG`.
- [ ] Offsite backup (restic/rclone/S3) + test odtworzenia — **poza tym PR**;
      zależy od S-08 i agenta infra.
- [ ] Cron/systemd dla backup/retention/healthcheck + zewnętrzny uptime —
      **poza tym PR**; zależy od S-08 i agenta infra.
- [x] Provisioning/prerekwizyty w dokumentacji; `docker login` w release
      i na hoście wdrożeniowym (deploy przez SSH).
- [x] CI: uruchamiać testy backup/restore/monitoring.
- [x] Smoke: read-only dla produkcji, OTP tylko na staging/feature flag.
- [x] Android release: podpis, `versionCode`, CI, HTTPS/cleartext (A-08/A-09).
- [x] Testy i dokumentacja.

## Kryteria akceptacji

- [x] Deploy nie startuje bez zielonego CI i skanu.
- [x] Rollback jest bezpieczny migracyjnie.
- [ ] Backup offsite i cron działają; test odtworzenia — **poza tym PR** (S-08/infra).
- [x] Smoke nie mutuje produkcji.
- [x] Android ma podpisany release i CI.
- [x] Testy DR w CI.
