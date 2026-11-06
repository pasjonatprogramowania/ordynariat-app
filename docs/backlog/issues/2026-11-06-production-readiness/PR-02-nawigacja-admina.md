# PR-02 — Panel admina ma wyłączone kluczowe pozycje menu

- **Severity:** BLOCKER
- **Priorytet:** P0
- **Warstwa:** admin
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `admin`, `ui`, `bug`, `P0`

## Problem

Pozycje menu „Pielgrzymki”, „Użytkownicy”, „RODO”, „Log dostępu” i „Status”
mają `disable`. Trasy i widoki istnieją, ale organizator nie ma do nich
drogi. Skutek: nie można przypisać nowego konta do pielgrzymki (jedyny ekran
to `UsersView`), zarządzać pielgrzymkami po wybraniu kontekstu ani wejść w
RODO/audyt/status.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/admin/src/App.vue:58-67` | Pielgrzymki `disable` |
| `apps/admin/src/App.vue:78-87` | RODO `disable` |
| `apps/admin/src/App.vue:175-184` | Użytkownicy `disable` |
| `apps/admin/src/App.vue:196-215` | Log/Status `disable` |
| `apps/admin/src/router/routes.ts` | trasy istnieją |
| `apps/admin/src/views/UsersView.vue:198-224` | przypisanie konta |

**Pewność:** potwierdzone.

## Zakres

- [ ] Włączyć pozycje menu dla admina/superadmina zgodnie z uprawnieniami.
- [ ] Jeśli funkcja niegotowa, ukryć ją **i** usunąć martwą trasę, a nie
      zostawiać `disable` bez wyjaśnienia.
- [ ] Dodać test nawigacji: admin widzi i otwiera moduły.
- [ ] Sprawdzić uprawnienia tras (guard) — włączenie menu nie może omijać reguł.

## Kryteria akceptacji

- [ ] Admin ma dostęp do pielgrzymek, użytkowników, RODO, logu i statusu.
- [ ] Pozycje niedostępne są ukryte, nie `disable`.
- [ ] Test E2E nawigacji panelu.
