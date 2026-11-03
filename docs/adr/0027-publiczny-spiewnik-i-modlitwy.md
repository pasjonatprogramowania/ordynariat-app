# ADR-0027: Publiczny dostęp do śpiewnika i modlitw

- **Status:** Zatwierdzony
- **Data:** 2026-11-03
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-03), agent implementujący
- **Dotyczy:** reguły kolekcji `songs` i `prayers`, aplikacja pielgrzyma (śpiewnik, modlitwy)

## Kontekst

ADR-0026 wyłączył publiczny odczyt wszystkich treści: plan, śpiewnik, modlitwy i mapa
wymagały zalogowania i przypisania konta do pielgrzymki. W praktyce śpiewnik i modlitwy
nie zawierają danych osobowych, a pielgrzymi korzystają z nich także przed zalogowaniem
(np. po instalacji PWA, w drodze, bez konta). Wymagane jest udostępnienie tych dwóch
kolekcji bez logowania, bez osłabiania pozostałych reguł.

## Rozważone alternatywy

- **Pozostawienie logowania do wszystkiego (stan po ADR-0026).**
  Odrzucone: blokuje podstawową funkcję śpiewnika i modlitw osobom bez konta.
- **Publiczny dostęp tylko do treści jednej „głównej” pielgrzymki.**
  Odrzucone: wymaga wskazania pielgrzymki publicznej w konfiguracji i komplikuje
  publikację treści; bramka publikacji i tak ogranicza wynik do gotowych rekordów.
- **Statyczny eksport śpiewnika do pliku.**
  Odrzucone: treści zmieniają się wraz z importem, a użytkownik ma widzieć aktualny stan.
- **Publiczny odczyt całej pielgrzymki (plan, mapa, ogłoszenia).**
  Odrzucone: plan i mapa mogą ujawniać szczegóły organizacyjne; decyzja dotyczy
  wyłącznie śpiewnika i modlitw.

## Decyzja

1. `songs` i `prayers` mają regułę odczytu:
   superadministrator, administrator właściwej pielgrzymki albo **każdy** (także anonim),
   gdy pielgrzymka jest opublikowana, a rekord przechodzi bramkę publikacji
   (opublikowany + źródło + weryfikacja, ADR-0018).
2. Zapis (create/update/delete) pozostaje wyłącznie dla superadministratora
   i administratora właściwej pielgrzymki.
3. Plan, wydarzenia, mapa, ogłoszenia, osoby i uczestnicy pozostają ograniczone
   do zalogowanego, przypisanego konta (ADR-0026 bez zmian).
4. Aplikacja pielgrzyma bez zalogowania pokazuje publiczne listy pieśni i modlitw;
   szczegóły działają po `slug` bez wyboru pielgrzymki.

## Konsekwencje

### Pozytywne

- Śpiewnik i modlitwy działają od pierwszego uruchomienia aplikacji, także offline
  po wcześniejszym wczytaniu (PWA cache).
- Brak danych osobowych w tych kolekcjach, więc ryzyko RODO się nie zmienia.

### Negatywne / koszty

- Opublikowane pieśni i modlitwy są dostępne publicznie (także poza aplikacją, przez API).
- Wyszukiwarka publiczna zwraca treści ze wszystkich opublikowanych pielgrzymek,
  więc organizator może zobaczyć duplikaty tych samych utworów.

## Powiązane

- [`0026-przydzial-kont-do-pielgrzymki.md`](0026-przydzial-kont-do-pielgrzymki.md)
- [`0018-proweniencja-tresci-spiewnika-i-modlitw.md`](0018-proweniencja-tresci-spiewnika-i-modlitw.md)
- [`../architecture/reguly-dostepu.md`](../architecture/reguly-dostepu.md)
