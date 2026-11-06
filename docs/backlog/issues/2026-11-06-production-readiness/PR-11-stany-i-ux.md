# PR-11 — Stany i UX: punkty, feedback, plan, usuwanie, E2E

- **Severity:** MEDIUM
- **Priorytet:** P2
- **Warstwa:** web, admin, testy
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `admin`, `ux`, `P2`

## Problem

Zbiór mniejszych, ale realnych problemów:

1. „Zapisane punkty”: brak akcji „Zapisz punkt” na mapie; usunięcie bez
   potwierdzenia/undo.
2. Zgłoszenie błędu pieśni zawsze pokazuje sukces, nawet gdy API odrzuciło.
3. Plan pokazuje „nie został opublikowany” także przy ładowaniu/błędzie sieci.
4. Usunięcie wydarzenia planu w adminie nie wymaga potwierdzenia.
5. Testy E2E krytycznych ścieżek mają słabe asercje (np. `plan-title` widoczny
   też bez sesji) i mogą dawać fałszywe zielone.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/views/MapView.vue:429-563`, `stores/userPoints.ts` | brak `add` w UI |
| `apps/web/src/views/SavedPointsView.vue:45-76` | usuwanie bez dialogu |
| `apps/web/src/views/SongView.vue:206-227` | ignorowany `Result` |
| `apps/web/src/views/PlanView.vue:23-44` | brak rozróżnienia stanów |
| `apps/admin/src/views/PlanAdminView.vue:321-329` | delete bez potwierdzenia |
| `tests/e2e/*` | słabe asercje |

**Pewność:** potwierdzone (kod/testy).

## Zakres

- [ ] Dodać zapis punktu z mapy + potwierdzenie/undo usunięcia.
- [ ] Feedback: sprawdzać `result.ok`, wymagać logowania/flagi.
- [ ] Plan: skeleton/error/empty z retry.
- [ ] Admin: potwierdzenie usunięcia wydarzenia.
- [ ] Wzmocnić E2E: sprawdzać treść planu i stan sesji, nie tylko tytuł.
- [ ] Testy jednostkowe/komponentowe.

## Kryteria akceptacji

- [ ] Wszystkie akcje mają czytelny stan i potwierdzenie.
- [ ] Brak fałszywych sukcesów.
- [ ] E2E wykrywa brak planu/mapy.
- [ ] Testy przechodzą.
