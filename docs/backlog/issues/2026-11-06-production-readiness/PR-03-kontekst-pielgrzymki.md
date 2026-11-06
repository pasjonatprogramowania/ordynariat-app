# PR-03 — Zmiana kontekstu pielgrzymki nie przeładowuje uczestników

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** admin
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `admin`, `bug`, `P1`

## Problem

Na `/pielgrzymki/A/uczestnicy` organizator wybiera w szufladzie pielgrzymkę B.
Nagłówek pokazuje B, ale tabela nadal zawiera uczestników A. Edycja wiersza
wysyła PATCH do uczestnika A, mimo że UI twierdzi, że to B.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/admin/src/views/ParticipantsView.vue:42` | `pilgrimageId` z route params |
| `apps/admin/src/features/context/components/ContextBar.vue:23-25` | `select()` tylko zapisuje kontekst |
| `apps/admin/src/App.vue:56` | brak watch na `activeId` |

**Pewność:** potwierdzone (kod).

## Zakres

- [ ] Po zmianie kontekstu przekierować na trasę nowej pielgrzymki albo
      przeładować widok i wyczyścić cache.
- [ ] Upewnić się, że `pilgrimageId` w żądaniach pochodzi z nowego kontekstu.
- [ ] Dodać test: zmiana A→B ładuje uczestników B; edycja trafia do B.
- [ ] Nie mieszać danych A/B w pamięci.

## Kryteria akceptacji

- [ ] Nagłówek i tabela zawsze pokazują tę samą pielgrzymkę.
- [ ] Edycja po zmianie kontekstu trafia do właściwego rekordu.
- [ ] Test E2E/komponentowy.
