# PR-05 — Pieśni/modlitwy tylko pierwsze 200 rekordów

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** admin, api-client
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `admin`, `bug`, `P1`

## Problem

Panel pieśni i modlitw pobiera tylko pierwszą stronę (`DEFAULT_PER_PAGE` 200),
a filtrowanie odbywa się lokalnie. W bazie jest 2607 pieśni i 7286 modlitw;
organizator widzi ~8% / ~3% i może tworzyć duplikaty.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/admin/src/views/SongsView.vue:74` | `listPage` bez paginacji |
| `apps/admin/src/views/PrayersView.vue:73` | to samo |
| `packages/api-client/src/repositories.ts:403-407` | pierwsza strona |
| `packages/shared/src/constants.ts:88-94` | limity 200 |
| live GET | 2607/7286 rekordów |

**Pewność:** potwierdzone (kod + live GET).

## Zakres

- [ ] Dodać serwerową paginację i wyszukiwanie (`@request`, `page`, `perPage`,
      `filter`).
- [ ] Nie pobierać wszystkich rekordów na raz.
- [ ] Zachować sortowanie i kategorie.
- [ ] Dodać test: >200 rekordów, wyszukiwanie znajduje rekord spoza pierwszej
      strony.
- [ ] Sprawdzić wydajność i UX na telefonie.

## Kryteria akceptacji

- [ ] Organizator widzi i wyszukuje wszystkie rekordy.
- [ ] Brak duplikatów z powodu ukrytych stron.
- [ ] Testy integracyjne/komponentowe.
