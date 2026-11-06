# PR-08 — Brak guardów tras i redirectu po logowaniu

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** web
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `web`, `auth`, `bug`, `P1`

## Problem

Brak `beforeEach`/`requiresAuth`; każdy widok robi własną bramkę. Gość na
`/aktualnosci` lub `/mapa/punkty` widzi „Brak danych” zamiast logowania. Po
logowaniu użytkownik zawsze trafia na `/moje-konto`, a nie na pierwotny adres
(`?redirect=` nie jest zapisywany).

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/router/index.ts:49-58` | brak guardów |
| `apps/web/src/views/OtpCodeView.vue:50-56` | zawsze `moje-konto` |
| `apps/web/src/views/LoginView.vue:27` | push bez `redirect` |

**Pewność:** potwierdzone.

## Zakres

- [ ] Dodać metadane `requiresAuth` i globalny guard z `?redirect=`.
- [ ] Po logowaniu wrócić na pierwotną trasę (walidować, że lokalna).
- [ ] Ujednolicić bramki widoków; usunąć sprzeczne komunikaty.
- [ ] Dodać testy: gość → login → redirect; zalogowany nie widzi logowania.
- [ ] Nie przekierowywać w pętli.

## Kryteria akceptacji

- [ ] Gość jest kierowany na logowanie z zachowaniem celu.
- [ ] Po OTP wraca na właściwą stronę.
- [ ] Testy E2E.
