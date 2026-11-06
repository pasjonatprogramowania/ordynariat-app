# PR-10 — Bramka a11y wyłączona; serious/critical

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web, ui, testy
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `a11y`, `testy`, `P1`

## Problem

Test `a11y.spec.ts` jest `skip`, bo axe zgłasza serious/critical na każdej
trasie (m.in. `aria-required-children`, kontrast, markery Leaflet). W trybie
ciemnym globalna reguła `body.body--dark * { color: #fff !important }` odbiera
znaczenie kolorom statusów. Zagnieżdżony `QPage` jest jednym ze źródeł.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `tests/e2e/a11y.spec.ts:15-22` | `test.skip` |
| `packages/ui/src/styles/quasar-surfaces.css:145-147` | nadpisywanie kolorów |
| `packages/ui/src/components/AppShell.vue:82-84` | `QPage` |
| widoki z drugim `<q-page>` | A-10 |

**Pewność:** potwierdzone przez autorów testu; wymaga pełnego axe po naprawach.

## Zakres

- [ ] Naprawić serious/critical na głównych trasach (login, plan, mapa,
      dokumenty, konto, admin).
- [ ] Usunąć globalne nadpisywanie kolorów w dark mode; użyć tokenów.
- [ ] Usunąć zagnieżdżony `QPage` (A-10).
- [ ] Włączyć axe w CI jako bramkę (z sensownym progiem).
- [ ] Sprawdzić klawiaturę, focus, kontrast, 44 px.

## Kryteria akceptacji

- [ ] `a11y.spec` nie jest `skip` i przechodzi.
- [ ] Brak serious/critical na kluczowych trasach.
- [ ] Dark mode czytelny.
- [ ] CI uruchamia axe.
