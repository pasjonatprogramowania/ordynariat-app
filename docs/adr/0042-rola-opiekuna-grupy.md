# ADR-0042: Rola opiekuna grupy (read-only + aktualności)

- **Status:** Zatwierdzony (uzupełniony przez ADR-0053: opiekun dopisuje osoby do własnej grupy z czatu)
- **Data:** 2026-11-08
- **Decydenci:** zespół panelu organizatora
- **Dotyczy:** `users.role`, `users.guardian_group`, `apps/api/migrations/1751002900_*`, `apps/api/hooks/users-guard.pb.js`, `packages/shared` (UserRole, schematy, mapery), `tests/integration/guardian-role.test.mjs`

## Kontekst

Właściciel produktu zatwierdził nową rolę: **opiekun** — dostęp jak admin, ale
tylko do odczytu, z wyjątkami: (a) widzi uczestników SWOJEJ grupy pielgrzymkowej,
(b) widzi ich profile, (c) może dodawać aktualności (news). Niczego innego nie
edytuje. Panel Użytkownicy pokazuje TYLKO konta adminów i opiekunów (konta
powiązane z uczestnikami mają się tam NIE pojawiać).

Inwentaryzacja (stan na 2026-11-08):

- Rola żyje w `users.role` (select `['user', 'admin']`, migracja `1751000000`),
  typ `UserRole` w `packages/shared/src/types.ts`, walidacja w `validation.ts`
  (`userRole`) i `schemas/records.ts` (`userRecordSchema`).
- Uczestnik pojawia się w Użytkownikach TYLKO jeśli ma konto: hook
  `onRecordRequestOTPRequest.pb.js` zakłada rekord `users` (`role = "user"`)
  przy pierwszym żądaniu kodu; `participants.user` jest ustawiane na
  `@request.auth.id` przy zapisie przez zalogowanego (pozostaje puste dla
  zapisów papierowych admina). Łańcuch: OTP request → `users` → zapis z `user = self`.
- Reguły to filtry tekstowe w migracjach (`1751000400`, `1751000500`,
  `1751001700`, `1751002300`); hooki JSVM (`users-guard.pb.js`) pilnują pól
  i pojedynczego superadministratora. Mechanizm dla tej zmiany: **reguły
  w migracji** (spójne z projektem).
- `adminSession.isAdmin` to `role === 'admin'`; guardy routera (`requiresAdmin`)
  blokują resztę. UI (widoki/komponenty) robi osobny strumień — ten ADR
  rozstrzyga tylko model i API.

## Decyzja

Przyjmujemy wartość roli **`opiekun`** oraz dedykowaną relację
**`users.guardian_group`** (opcjonalna relacja do `groups`, max 1, bez cascade
delete, migracja TYLKO additive — zero kasowania pól):

- Łańcuch `groups.leader_participant → participants.user → users` (preferowany
  we wstępnej propozycji) jest **niewiarygodny** dla opiekunów zakładanych przez
  organizatora: admin tworzy konto opiekuna w Użytkownikach i rekord uczestnika
  w Uczestnikach jako dwa niezależne wiersze, a `participants.user` zostaje
  puste (nie ma logowania OTP po stronie opiekuna przy zakładaniu). Dlatego
  przypisanie trzyma wprost rekord `users.guardian_group`.
- Zakładanie opiekunów: superadministrator bez ograniczeń; administrator
  pielgrzymki P może założyć TYLKO opiekuna ze swojej pielgrzymki
  (`assigned_pilgrimage = P` + `guardian_group` z grupą z P). Wymusza to
  `users.createRule` (reguła przepuszcza superadministratora albo admina
  z przypisaną pielgrzymką) + hook `users-guard` (odrzuca 400 resztę,
  w tym próbę nadania roli `admin` przez admina). Rola opiekuna jest ściśle
  słabsza od administratora (nie rusza kont admin, nie zmienia ról), więc
  scoped tworzenie NIE jest eskalacją uprawnień — tylko delegowaniem w dół.
  Hasło ustawia serwer (losowe, nieudostępniane; logowanie odbywa się kodem
  OTP), bo panel haseł nie zbiera.
- Macierz uprawnień (reguły API + hook):
  - `participants`: opiekun czyta (list/view) rekordy, gdzie `group` jest jego
    `guardian_group` i `pilgrimage` jest jego `assigned_pilgrimage`; zapis
    (create/update/delete) — brak (klauzule właściciela wymagają `role = "user"`).
  - `users`: opiekun czyta tylko siebie; admin list/view widzi tylko role
    `admin`/`opiekun` (`role != "user"` w klauzuli admina) — konta zwykłych
    uczestników znikają z panelu. Update/delete bez zmian (przepływ
    przypisywania kont bez pielgrzymki zostaje).
  - `news`: opiekun dostaje create (w swojej pielgrzymce) oraz read
    opublikowanych (jak pielgrzym); update/delete tylko admin.
  - Reszta kolekcji: bez zmian — opiekun widzi to, co każdy zalogowany
    pielgrzym swojej pielgrzymki (treści opublikowane), poza tym brak dostępu.
- Hook `users-guard.pb.js`: pole `guardian_group` jest chronione jak
  `assigned_pilgrimage` (opiekun/zwykły użytkownik nie zmienia go sam;
  przy tworzeniu przez nieuprawnionych zerowane).

## Konsekwencje

### Pozytywne

- Jedno miejsce przypisania (konto → grupa), niezależne od tego, czy opiekun
  ma rekord uczestnika i czy `participants.user` jest wypełnione.
- Twarda reguła serwerowa za filtrem panelu: opiekun nie wylistuje zwykłych
  kont nawet z pominięciem UI.
- Brak migracji danych: istniejące konta (`user`/`admin`) działają bez zmian.

### Negatywne / koszty

- Dwa źródła „kto jest opiekunem" w okresie przejściowym: `groups.leader_participant`
  (ADR-0041, kontakt do wyświetlenia) i `users.guardian_group` (uprawnienia).
  Spójność pilnuje organizator przy zakładaniu konta (osobny strumień UI).
- Niezaopiekowane konta `user` bez pielgrzymki znikają z listy admina (filtr
  `role != "user"` obejmuje też je, nie tylko konta uczestników) — przypisanie
  takiego konta wymaga superadministratora albo nadania roli przy tworzeniu.
- Reguła `pilgrimage = assigned_pilgrimage` w klauzuli opiekuna zakłada, że
  `participants.pilgrimage` jest wiarygodne (pilnują tego reguły create);
  zgodność grupy z pielgrzymką przy zakładaniu/promowaniu opiekuna waliduje
  serwer (hook `users-guard`, 400 przy niezgodności) - UI jej nie musi.
- Guardy routera i `isAdmin` poszerzone o personel (`isStaff` = admin|opiekun;
  `canEdit` tylko dla admina) w osobnym strumieniu UI w ramach tej samej zmiany.

### Neutralne

- Wartość roli w API to `opiekun` (polski identyfikator, jak `leader_participant`
  — wyjątek od angielskich nazw, podyktowany werdyktem produktu).
- Konto opiekuna zakłada superadministrator albo administrator swojej
  pielgrzymki (reguła `users.createRule` + hook, patrz „Decyzja"); samodzielna
  rejestracja kont opiekunów nie istnieje (anonim dostaje 400).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Łańcuch `leader_participant → participants.user → users` bez nowego pola | `participants.user` jest puste dla opiekunów założonych przez organizatora (brak OTP przy zakładaniu); łańcuch działa tylko dla opiekunów, którzy sami się zapisali |
| Dopasowanie po e-mailu (`participants.email = users.email`) | E-mail uczestnika może różnić się od konta (model dopuszcza); kruche, bez twardej reguły |
| Opiekun jako `assigned_pilgrimage` + cała pielgrzymka do odczytu | Za szerokie: opiekun widziałby WSZYSTKICH uczestników pielgrzymki, a ma widzieć tylko swoją grupę |
| Usunięcie kont `user` z bazy zamiast filtra | Kasowanie danych bez zgody; filtr w regule + kliencie wystarcza |

## Powiązane

- Issues: pakiet panelu organizatora (strumień UI: `requiresAdmin`, `isAdmin`, filtr listy)
- Dokumentacja: `docs/architecture/model-danych.md` (kolekcje `users`, `participants`)
- ADR-0002 (PocketBase), ADR-0014 (kontrakt warstwy danych), ADR-0026 (przydział kont), ADR-0041 (opiekun grupy jako relacja)
