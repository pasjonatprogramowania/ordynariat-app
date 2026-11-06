# S-02 — Publiczna rejestracja kont i fałszywa zgoda marketingowa

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** api
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `rodo`, `P1`

## Problem

`users.createRule = ""` pozwala anonimowo tworzyć konta:

- nowy e-mail → 200 i konto,
- istniejący e-mail → 400 (unikalność), czyli **oracle enumeracji**,
- atakujący ustawia `name`, `phone`, `consent_marketing=true`,
  `emailVisibility=true`.

Gdy ofiara później loguje się OTP, hook znajduje istniejący rekord i **nie
nadpisuje** pól — dostaje profil utworzony przez atakującego. Fałszywa zgoda
marketingowa trafia do rejestru RODO bez podstawy.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/migrations/1751000000_users.js:23` | `users.createRule = ''` |
| `apps/api/hooks/users-guard.pb.js:64-80` | zeruje tylko rolę/przypisanie/verified; nie czyści `name`/`phone`/`consent` |
| `apps/api/hooks/onRecordRequestOTPRequest.pb.js:164-175` | konto z OTP tworzone przez `$app.save` (omija reguły) |
| `tests/integration/security-hardening.test.mjs:144-159` | test potwierdza anonimowe POST 200 |

**Pewność:** potwierdzone (test w repo).

## Zakres

- [ ] Ustawić `users.createRule = null`; konta tworzy wyłącznie hook OTP i
      superuser.
- [ ] W hooku OTP czyścić `name`, `phone`, `consent_marketing`,
      `emailVisibility` przy nowym koncie (albo ustawiać tylko bezpieczne
      domyślne).
- [ ] Dodać testy negatywne: anonimowy POST → 403/404; duplikat e-maila nie
      ujawnia istnienia konta; `consent_marketing` nie da się ustawić
      publicznie.
- [ ] Sprawdzić, czy seed/panel nie polegają na publicznym create.
- [ ] Zaktualizować model/README, jeśli rejestracja ma być osobnym endpointem.

## Kryteria akceptacji

- [ ] Anonimowy `POST /api/collections/users/records` jest odrzucany.
- [ ] OTP nadal tworzy konto i loguje.
- [ ] Brak oracle enumeracji przy rejestracji.
- [ ] Testy reguł dostępu przechodzą.

## Ryzyka

- Wyłączenie create może zepsuć seed/e2e, jeśli używają publicznego POST —
  sprawdzić i przestawić na superusera/OTP.
- Nie zmieniać reguł bez migracji; stare bazy muszą dostać tę samą regułę.
