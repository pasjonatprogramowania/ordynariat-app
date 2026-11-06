# S-07 — Brak serwerowego unieważnienia sesji

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api, api-client, web, admin
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `web`, `P1`

## Problem

Token JWT żyje 30 dni, jest w `localStorage` i nie ma serwerowego unieważnienia.
`logout()` czyści tylko lokalny storage. Aktywny użytkownik w ostatnich 7
dniach dostaje nowy token przy starcie, więc sesja może trwać praktycznie
bezterminowo. Kradzież tokenu (XSS, fizyczny dostęp, kopia storage) daje
dostęp do konta do wygaśnięcia; jedynym unieważnieniem jest zmiana e-maila lub
usunięcie konta.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `packages/api-client/src/session.ts:11-12,199-204` | token/user w localStorage, `clear()` lokalne |
| `apps/web/src/app/appData.ts:94-103` | odświeżanie w ostatnich 7 dniach |
| `apps/api/migrations/1751000000_users.js:20` | konfiguracja auth |
| `docs/adr/0030-hardening-bezpieczenstwa-api.md:102` | świadome odroczenie |

**Pewność:** potwierdzone kodem.

## Zakres

- [ ] Dodać endpoint „wyloguj wszystkie urządzenia”/rotację `tokenKey`
      (server-side `$app.save`), wymagający auth.
- [ ] Dodać akcję w ustawieniach konta (web/admin) z potwierdzeniem.
- [ ] Rozważyć krótszy czas życia tokenu + refresh (np. 7 dni) i rotację przy
      podejrzeniu kradzieży.
- [ ] Po zmianie hasła/e-maila unieważniać sesje (jeśli PB tego nie robi).
- [ ] Test: stary token po „wyloguj wszystkie” → 401.
- [ ] Udokumentować w ADR-0030/0035; nie obiecywać w UI, dopóki nie działa.

## Kryteria akceptacji

- [ ] Użytkownik może unieważnić wszystkie sesje.
- [ ] Stary token natychmiast przestaje działać.
- [ ] Web/admin nie tracą sesji bez powodu.
- [ ] Testy integracyjne.

## Ryzyka

- Rotacja `tokenKey` wylogowuje też bieżące urządzenie; UI musi ostrzec.
- Nie przechowywać tokenu w cookie bez CSRF; na razie zostaje Authorization.
