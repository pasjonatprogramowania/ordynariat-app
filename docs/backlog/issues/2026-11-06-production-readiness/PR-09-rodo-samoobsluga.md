# PR-09 — RODO samoobsługowe niedostępne w UI

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `rodo`, `feature`, `P1`

## Problem

Backend i repozytorium GDPR są gotowe (`exportMyData`, `requestDeletion`,
`confirmDeletion`), a dialog usunięcia konta i composable wycofania zgody
istnieją — ale nie są nigdzie renderowane. W „Moim koncie” nie ma eksportu,
wycofania zgód ani usunięcia konta.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/features/account/components/DeleteAccountDialog.vue` | komponent istnieje, brak użycia |
| `apps/web/src/features/account/composables/useConsentWithdrawal.ts` | brak użycia |
| `apps/web/src/views/AccountView.vue:92-211` | brak sekcji RODO |
| `packages/api-client/src/repositories/gdprRepo.ts:27-47` | API gotowe |

**Pewność:** potwierdzone.

## Zakres

- [ ] Dodać sekcję „Moje dane i zgody”: eksport JSON, lista zgód z wersją i
      datą, wycofanie zgód, usunięcie konta.
- [ ] Potwierdzenia i komunikaty zgodne z RODO.
- [ ] Eksport tylko własnych danych; nie logować treści.
- [ ] Dodać testy E2E/komponentowe.
- [ ] Uzupełnić dokumentację RODO.

## Kryteria akceptacji

- [ ] Pielgrzym może wyeksportować dane, wycofać zgodę i usunąć konto.
- [ ] Wszystkie akcje mają potwierdzenie i czytelny wynik.
- [ ] Testy.
