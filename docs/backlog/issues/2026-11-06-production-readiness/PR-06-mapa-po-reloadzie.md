# PR-06 — Mapa pusta po reloadzie/deep-linku

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `bug`, `P1`

## Problem

Po odświeżeniu `/mapa` lub wejściu z linku `MapView.onMounted` kończy się,
gdy `session.isAuthenticated` jest jeszcze `false` (sesja odtwarza się
później). Po pojawieniu się sesji Leaflet nie jest inicjalizowany — mapa
zostaje pusta do ponownego wejścia w trasę.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/views/MapView.vue:371-395` | `onMounted` z early return |
| `apps/web/src/App.vue:48-54` | `initAppData` po montowaniu |
| brak `watch` na `isAuthenticated` | brak ponownej inicjalizacji |

**Pewność:** potwierdzone (kod); wymaga E2E reload.

## Zakres

- [ ] Po odtworzeniu sesji zainicjalizować mapę (watch/`nextTick`).
- [ ] Nie inicjalizować dwa razy; zwolnić poprzednią instancję.
- [ ] Obsłużyć deep-link i powrót z tła.
- [ ] Dodać test E2E: reload `/mapa` → mapa i markery.
- [ ] Sprawdzić, czy `session.restore()` nie jest zbyt późno dla innych widoków.

## Kryteria akceptacji

- [ ] Mapa działa po reloadzie i deep-linku.
- [ ] Brak wycieku instancji Leaflet.
- [ ] Test E2E.
