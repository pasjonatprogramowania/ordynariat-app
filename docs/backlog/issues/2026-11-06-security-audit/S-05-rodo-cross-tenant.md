# S-05 — RODO/security events czytelne cross-tenant

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api, admin
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `admin`, `rodo`, `P1`

## Problem

`data_requests` (rejestr wniosków RODO), `security_events` i
`retention_reports` mają reguły `role = "admin"` bez powiązania z
pielgrzymką. Administrator pielgrzymki A widzi i edytuje wnioski/notatki
dotyczące pielgrzymki B. Pole `notes` może zawierać dane osobowe z wniosku o
sprostowanie.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/migrations/1751000510_rodo_security.js:88-92` | `listRule/viewRule/updateRule = role admin` |
| `apps/admin/src/features/gdpr/views/GdprRequestsView.vue:22-50` | widok pobiera wszystkie wnioski |
| `packages/api-client/src/repositories/gdprRepo.ts:103-117` | brak filtra pielgrzymki |
| `apps/api/hooks/gdpr.pb.js:277` | notes z dowolną treścią |

**Pewność:** potwierdzone kodem; brak testu cross-tenant.

## Zakres

- [ ] Dodać `pilgrimage` do `data_requests` (jeśli brak) i ograniczyć reguły
      do `ADMIN_OF(pilgrimage)` albo tylko `is_superadmin`.
- [ ] To samo dla `security_events`/`retention_reports`.
- [ ] W panelu filtrować po aktywnej pielgrzymce; superadmin widzi wszystko.
- [ ] Testy negatywne: admin A nie widzi wniosku B.
- [ ] Zdecydować, czy `notes` może zawierać PII; jeśli tak, ograniczyć dostęp.

## Kryteria akceptacji

- [ ] Admin pielgrzymki A nie widzi żadnego rekordu B.
- [ ] Superadmin widzi wszystkie.
- [ ] Testy cross-tenant w CI.
- [ ] Dokumentacja RODO zaktualizowana.

## Ryzyka

- Brak relacji `pilgrimage` w istniejących danych — migracja musi przypisać
  wnioski lub pozostawić je tylko superadminowi.
- Nie ujawniać `notes` w logach.
