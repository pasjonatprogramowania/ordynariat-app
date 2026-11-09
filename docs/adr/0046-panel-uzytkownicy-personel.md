# ADR-0046: Panel Użytkownicy — tylko personel, filtr funkcji i widoczność e-maili

- **Status:** Zatwierdzony
- **Data:** 2026-11-09
- **Decydenci:** właściciel produktu
- **Dotyczy:** `users.emailVisibility`, `apps/admin/src/views/UsersView.vue`, `apps/admin/src/components/users/UserCreateDialog.vue`, `apps/api/hooks/users-guard.pb.js`, `apps/api/hooks/onRecordRequestOTPRequest.pb.js`, `apps/api/hooks/demoLogin.pb.js`
- **Zastępuje w części:** [ADR-0044](0044-funkcja-uczestnika-i-opiekun-grupy.md) (pkt 1 — zakres listy Użytkownicy)

## Kontekst

ADR-0044 otworzył panel Użytkownicy na konta z rolą `user`, żeby nadać
uczestnikowi funkcję. W praktyce:

1. Lista pokazywała tylko jedno konto (zalogowanego administratora).
2. PocketBase ukrywa e-mail innych rekordów auth (`emailVisibility = false`,
   utwardzenie S-02), a dekoder klienta wymaga niepustego `email` — pozostałe
   rekordy były po cichu odrzucane. `totalItems` pokazywał 187, tabela 1 wiersz.
3. Uczestnicy mają własny panel (Uczestnicy), więc ich konta w Użytkownikach
   tylko zaśmiecały listę.

Właściciel produktu zdecydował: panel Użytkownicy obsługuje wyłącznie personel
(organizator, opiekun), a uczestnicy są zarządzani w panelu Uczestnicy.
Dodatkowo lista ma filtrować po funkcji.

## Decyzja

1. **Zakres panelu.** Zapytanie listy w `UsersView` zawsze zawiera filtr
   `role != "user"`; panel pokazuje konta `admin` i `opiekun` w zakresie
   pielgrzymki administratora. Uczestnicy są wyłącznie w panelu Uczestnicy.
2. **Dodawanie kont.** Dialog Użytkownicy zakłada tylko `opiekun` (domyślnie)
   i `admin` (superadministrator). Uczestnicy powstają w panelu Uczestnicy.
3. **Filtr funkcji.** Nad tabelą jest wybór „Funkcja": wszystkie / organizator /
   opiekun. Filtr działa po stronie serwera razem z `role != "user"`.
4. **Reguły kolekcji bez zmian.** `users.listRule`/`viewRule` pozostają jak po
   ADR-0044 (uczestnik widoczny w zakresie pielgrzymki). Panel Uczestnicy
   szuka istniejącego konta po e-mailu (`ParticipantCreateDialog`), więc
   odcięcie roli `user` na poziomie API zepsułoby linkowanie kont do
   uczestników. Wykluczenie uczestników z Użytkowników jest filtrem widoku,
   nie regułą dostępu.
5. **Widoczność e-maili.** `emailVisibility = true` dla wszystkich kont
   (migracja `1751004000_users_email_visibility.js`); hooki wymuszają ją przy
   tworzeniu i każdej aktualizacji (OTP, panel, demo). Widoczność nadal
   ograniczają reguły `listRule`/`viewRule`: właściciel konta,
   superadministrator (`is_superadmin`) i administrator tej samej
   pielgrzymki. Uczestnik nie może listować innych kont.
6. **S-02 bez zmian poza widocznością.** Publiczna rejestracja pozostaje
   zamknięta, a pola profilu i zgody są zerowane przy zakładaniu konta OTP.
   E-mail konta OTP jest od teraz widoczny dla uprawnionych administratorów;
   te same adresy były już dostępne w panelu Uczestnicy (`participants.email`),
   więc zakres ujawnianych danych się nie poszerza.

## Konsekwencje

- Pozytywne: lista Użytkowników działa i pokazuje e-maile personelu; uczestnicy
  są w jednym miejscu (panel Uczestnicy); filtr funkcji skraca pracę; panel
  Uczestnicy nadal linkuje istniejące konta po adresie.
- Negatywne: e-mail konta jest widoczny dla administratorów jego pielgrzymki
  (wcześniej ukryty) — to warunek działania obu paneli.
- Ryzyko: ręczne utworzenie konta poza panelem (`$app.save` w nowym kodzie)
  wymaga ustawienia `emailVisibility` jawnie; hooki pokrywają ścieżki HTTP.
- Test S-02 pilnuje pól profilu i zamkniętej rejestracji; test ADR-0046 —
  że administrator widzi e-mail personelu i uczestnika w swoim zakresie.

## Rozważone alternatywy

- **Odcięcie `role = "user"` w `users.listRule`** — odrzucone: panel
  Uczestnicy nie znalazłby istniejącego konta po e-mailu i próbowałby założyć
  duplikat (400).
- **`emailVisibility = true` tylko dla personelu** — odrzucone: wyszukiwanie
  konta uczestnika w panelu Uczestnicy wymaga e-maila w odpowiedzi API.
- **Osobny endpoint listujący konta z e-mailami** — odrzucone: duplikuje
  paginację, filtr i reguły PocketBase; więcej kodu bez korzyści.
- **Lista bez e-maili (identyfikacja po nazwie)** — odrzucone: e-mail jest
  tożsamością logowania OTP i jedynym unikalnym identyfikatorem konta.
