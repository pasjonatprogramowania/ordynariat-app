# S-08 — Backupy jawne i bez offsite

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** infra
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `infra`, `rodo`, `P1`

## Problem

`infra/age/recipient.txt` zawiera `REPLACE_ME`, więc `backup.sh` nie ma
poprawnego klucza i **zostawia jawny katalog** z `data.db`, `storage/` i
kluczem podpisu. `deploy.sh` wywołuje backup bez `--require-encryption`, więc
każde wdrożenie produkcyjne tworzy nieszyfrowaną kopię danych osobowych.
Dodatkowo nie ma żadnego mechanizmu wysyłki poza serwer — wszystkie kopie
giną z hostem.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `infra/age/recipient.txt:4` | `REPLACE_ME` |
| `infra/scripts/backup.sh:283-290,350-356` | brak klucza → jawny katalog + warn |
| `infra/scripts/deploy.sh:74-85` | backup bez `--require-encryption` |
| `docs/architecture/operacje.md:203-208` | dokumentacja obiecuje offsite |
| brak `rclone`/`restic`/S3 w repo | brak replikacji |

**Pewność:** potwierdzone (stan repo); zależy od realnego klucza na serwerze.

## Zakres

- [x] W produkcji brak poprawnego klucza age = **błąd**, nie warning.
- [x] `deploy.sh` woła backup z `--require-encryption` (lub
      `BACKUP_REQUIRE_ENCRYPTION=1`).
- [x] `RECIPIENT_FILE` rozwiązywać od `REPO_ROOT`, nie CWD.
- [ ] Dodać offsite: szyfrowana replikacja (restic/rclone/S3) + test
      odtworzenia z kopii zdalnej. — **interfejs `BACKUP_OFFSITE_CMD` + docs
      (`operacje.md` § 3.6); dostawca wymaga ADR, test na żywym magazynie
      pozostaje otwarty.**
- [x] `healthcheck.sh` ma rozróżniać „backup jawny” od OK.
- [x] Test: bez klucza w `APP_ENV=production` backup kończy się błędem.
- [x] Wstawić realny klucz age w checklistę wdrożenia (nie do repo).

## Kryteria akceptacji

- [x] Produkcyjny backup jest zawsze szyfrowany.
- [ ] Kopia istnieje poza hostem. — **po ustawieniu `BACKUP_OFFSITE_CMD`;
      dostawca do wyboru w ADR.**
- [ ] Odtworzenie z offsite przechodzi test. — **procedura opisana, brak
      dostawcy w repo.**
- [x] Brak klucza blokuje deploy/backup.
- [x] Dokumentacja zgodna z kodem.

## Ryzyka

- Utrata klucza age = utrata backupów; przechowywać w sejfie.
- Offsite może kosztować; wybrać minimalny plan i retencję.
- Nie logować ścieżek/kluczy w plaintext.
