# PR-04 — Formularz konta startuje pusty i zeruje dane

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `bug`, `P1`

## Problem

„Moje konto” pokazuje pusty formularz, mimo że pielgrzym ma zapisany telefon,
rozmiar koszulki i kontakt awaryjny. Zapis samego rozmiaru wysyła wszystkie
pola jako puste i **czyści** telefon/kontakt.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/views/AccountView.vue:15-20` | `edit` inicjalizowane pustymi stringami |
| `:49-61` | brak wypełnienia z `mySignup` |
| `:166-209` | formularz i `saveContact()` |
| `packages/shared/src/mappers` | puste pola → puste stringi |

**Pewność:** potwierdzone.

## Zakres

- [ ] Po `loadMine()` wypełnić `edit` wartościami rekordu.
- [ ] Wysyłać tylko zmienione pola albo scalać z istniejącym rekordem.
- [ ] Nie nadpisywać pól pustymi wartościami bez jawnego „wyczyść”.
- [ ] Dodać test: zapis jednego pola nie zeruje pozostałych.
- [ ] Obsłużyć błąd i stan zapisu.

## Kryteria akceptacji

- [ ] Formularz pokazuje zapisane dane.
- [ ] Zapis częściowy nie niszczy danych.
- [ ] Test jednostkowy/komponentowy.
