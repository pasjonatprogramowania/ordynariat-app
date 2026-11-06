# S-06 — Usuwanie konta omija dwuetapowy proces

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `rodo`, `P1`

## Problem

`DELETE /api/collections/users/records/{id}` jest dozwolone dla właściciela
konta (`id = @request.auth.id`). Omija to cały proces RODO
`deletion-request` → kod e-mail → `deletion-confirm`. Skutki:

- konto znika natychmiast, bez potwierdzenia i bez kodu,
- rekord uczestnika (`participants.user`) zostaje z danymi (PESEL, zdrowie,
  kontakt), traci tylko powiązanie,
- brak wpisu w `access_logs`,
- superadmin może usunąć własne konto (brak blokady „ostatni superadmin”).

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/migrations/1751002200_security_hardening.js:17` | `deleteRule` z `id = @request.auth.id` |
| `apps/api/hooks/users-guard.pb.js:226-230` | self-delete przechodzi `e.next()` |
| `apps/api/migrations/1751000100_domain.js:128-136` | `participants.user` cascadeDelete=false |
| `apps/api/hooks/accessLog.pb.js:124-135` | brak akcji `users` |
| `apps/api/hooks/gdpr.pb.js:58-260` | dwuetapowy proces usuwania |

**Pewność:** potwierdzone kodem; brak testu self-delete.

## Zakres

- [ ] Usunąć `id = @request.auth.id` z `deleteRule`; tylko superadmin/RODO.
- [ ] Usuwanie konta realizować wyłącznie przez `gdpr/deletion-*` (albo
      dodać ten sam kod potwierdzenia w hooku).
- [ ] Zablokować usunięcie ostatniego `is_superadmin`.
- [ ] Zdecydować, co z rekordem uczestnika: anonimizacja, soft delete czy
      usunięcie kaskadowe; udokumentować RODO.
- [ ] Logować akcję bez PII (hash/id).
- [ ] Testy: self-delete → 403; superadmin self-delete → 403; RODO działa.

## Kryteria akceptacji

- [ ] Zwykły użytkownik nie może usunąć konta przez DELETE.
- [ ] Proces RODO nadal działa.
- [ ] Ostatni superadmin nie może zostać usunięty.
- [ ] Dane uczestnika są zgodnie z decyzją RODO.
- [ ] Testy w CI.

## Ryzyka

- Użytkownicy mogą oczekiwać szybkiego usunięcia; UI musi prowadzić do RODO.
- Migracja reguły nie może zablokować legalnego usuwania przez superusera.
