# ADR-0044: Funkcja uczestnika i opiekun grupy jako rola konta

- **Status:** Zatwierdzony
- **Data:** 2026-11-09
- **Decydenci:** właściciel produktu
- **Dotyczy:** `users.role`, `users.guardian_group`, `groups.leader_participant`, `apps/admin/src/components/users/*`, `apps/admin/src/components/groups/*`, `apps/admin/src/components/participants/*`, migracja `1751003000_*`, `apps/api/hooks/users-guard.pb.js`
- **Zastępuje w części:** [ADR-0041](0041-opiekun-grupy-jako-relacja.md) (opiekun grupy w UI), [ADR-0042](0042-rola-opiekuna-grupy.md) (zakres listy Użytkowników)

## Kontekst

Po wdrożeniu ADR-0041 (opiekun grupy = uczestnik) i ADR-0042 (rola
`opiekun` + `users.guardian_group`) powstały dwa niespójne modele:

1. Formularz grupy nadal wybierał opiekuna spośród **wszystkich
   uczestników** (`groups.leader_participant`), więc zwykły uczestnik
   bez funkcji `opiekun` mógł zostać przypisany jako opiekun grupy.
2. Panel Użytkownicy ukrywał konta z rolą `user` i nie pozwalał nadać
   funkcji **uczestnik**, więc osoba dodana ręcznie w Uczestnikach nie
   miała funkcji i nie mogła się zalogować.
3. Numery telefonu były prezentowane w różnych formatach (`+48 …`
   i bez prefiksu), bo walidacja dopuszczała 6–40 dowolnych znaków.

Właściciel produktu potwierdził: funkcja to `users.role`
(uczestnik / opiekun / administrator), a opiekunem grupy może być
wyłącznie konto z rolą `opiekun`.

## Decyzja

1. **Funkcja osoby = `users.role`.** Panel Użytkownicy pozwala założyć
   konto z rolą `uczestnik` (`user`), `opiekun` oraz `admin`
   (ta ostatnia tylko superadministrator). Konta z rolą `user` są
   widoczne w panelu w zakresie pielgrzymki administratora.
2. **Opiekun grupy = konto z rolą `opiekun`.** Formularz grupy wybiera
   opiekuna spośród użytkowników `role = "opiekun"` przypisanych do
   pielgrzymki grupy i zapisuje `users.guardian_group` (poprzedni
   opiekun zostaje odpięty). `groups.leader_participant` pozostaje
   w bazie jako relacja legacy (kontakt), ale UI go nie zapisuje.
3. **Dodawanie uczestnika z funkcją.** Dialog Uczestnicy ma pole
   „Funkcja”: `uczestnik` (domyślnie) lub `opiekun`. Zapis tworzy
   rekord uczestnika oraz konto użytkownika z odpowiednią rolą
   (opiekun dodatkowo wymaga grupy → `guardian_group`) i linkuje
   `participants.user`. Jeśli konto z tym adresem już istnieje,
   jest tylko linkowane.
4. **Telefon w jednym formacie.** Wspólny `formatPhonePl` prezentuje
   numery jako `+48 XXX XXX XXX`; walidacja wymaga 9 cyfr
   (opcjonalny prefiks `+48`, spacje i myślniki dozwolone).

## Konsekwencje

- Pozytywne: jedna definicja funkcji i opiekuna; koniec z uczestnikiem
  w roli opiekuna; spójne numery; ręcznie dodany uczestnik może się
  zalogować i ma funkcję.
- Negatywne: panel Użytkownicy pokazuje teraz także konta `user`
  (w zakresie pielgrzymki) — zmiana względem ADR-0042; wymaga
  migracji reguł `users.listRule`/`viewRule`.
- Ryzyko: konta zakładane ręcznie przed wdrożeniem nie mają
  `participants.user`; operator może je powiązać ponownie przez
  edycję uczestnika (funkcja bez zmiany e-maila).

## Rozważone alternatywy

- **Filtrowanie uczestników po powiązanym koncie `opiekun`** —
  odrzucone: wymagałoby podwójnego źródła prawdy (relacja + rola)
  i nadal pozwalało wybrać osobę bez konta.
- **Pozostawienie ukrytych kont `user` (ADR-0042)** — odrzucone:
  uniemożliwia nadanie funkcji uczestnik i zarządzanie kontami
  ręcznie dodanych osób.
- **Walidacja telefonu bez normalizacji** — odrzucone: nie rozwiązuje
  niespójnego wyświetlania w istniejących danych.
