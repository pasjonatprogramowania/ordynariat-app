# ADR-0026: Przypisanie konta do jednej pielgrzymki

- **Status:** Zatwierdzony
- **Data:** 2026-11-03
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-03), agent implementujący
- **Dotyczy:** `users`, reguły dostępu kolekcji treści, panel organizatora, aplikacja pielgrzyma

## Kontekst

Dotychczas rola `admin` dawała dostęp do wszystkich pielgrzymek, a zwykły
użytkownik widział wszystkie opublikowane treści. Wymagane jest rozdzielenie:

- administrator jednej pielgrzymki nie widzi ani nie edytuje danych innej,
- konto superadministratora widzi wszystkie pielgrzymki (docelowo jedno konto),
- nowy użytkownik po zalogowaniu oczekuje na ręczne przypisanie do pielgrzymki,
- przypisanie wykonuje organizator w panelu, a nie użytkownik.

## Decyzja

1. `users` dostaje pola:
   - `assigned_pilgrimage` — relacja do jednej pielgrzymki (pusta = oczekiwanie),
   - `is_superadmin` — widzi wszystkie pielgrzymki.
2. Reguły dostępu kolekcji treści wymagają zgodności `pilgrimage` z
   `@request.auth.assigned_pilgrimage`; `is_superadmin` omija to ograniczenie.
   Publiczny odczyt treści bez logowania zostaje wyłączony.
3. Administrator pielgrzymki może przypisać konto bez pielgrzymki wyłącznie do
   własnej pielgrzymki. Zmiana roli i flagi superadministratora należy do
   superadministratora.
4. W systemie może istnieć tylko jedno konto z `is_superadmin = true`; pilnuje
   tego hook `users-guard.pb.js`.
5. Konta bez `assigned_pilgrimage` widzą ekran oczekiwania i nie ładują treści.
6. Konto demo organizatora jest superadministratorem; konto demo pielgrzyma pozostaje bez przypisania, żeby pokazać przepływ oczekiwania.

## Rozważone alternatywy

- **Wiele pielgrzymek na konto (`assigned_pilgrimages`, relacja wielokrotna).**
  Odrzucone: wymaganie mówi o jednej pielgrzymce na konto, a relacja
  wielokrotna komplikuje reguły i UI bez potrzeby.
- **Uprawnienia w osobnej kolekcji (`user_pilgrimage_access`).**
  Odrzucone: dodatkowa kolekcja i zapytania przy każdym odczycie; pole
  w `users` wystarcza dla jednej relacji i jest prostsze w regułach.
- **Brak izolacji administratorów (dotychczasowe zachowanie).**
  Odrzucone: organizator pielgrzymki A mógł edytować dane pielgrzymki B.
- **Publiczny odczyt treści bez logowania.**
  Odrzucone: decyzja produktu — plan, śpiewnik i mapa mają być widoczne
  dopiero po przypisaniu konta.

## Konsekwencje

### Pozytywne

- Izolacja danych między pielgrzymkami jest egzekwowana po stronie API, nie tylko w UI.
- Superadministrator ma jedno miejsce do przydzielania administratorów i uczestników.
- Nowy użytkownik nie zobaczy treści, zanim organizator go nie przypisze.

### Negatywne / koszty

- Każde nowe konto wymaga ręcznej pracy organizatora.
- Publiczne treści (plan, śpiewnik, mapa) nie są już dostępne bez logowania.
- Reguły kolekcji są bardziej złożone; zmiana wymaga testu reguł dostępu.

## Powiązane

- [`model-danych.md`](../architecture/model-danych.md)
- [`reguly-dostepu.md`](../architecture/reguly-dostepu.md)
- [`rodo.md`](../architecture/rodo.md)
