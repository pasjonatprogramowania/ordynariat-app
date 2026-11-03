# ADR-0029: Konto demo pielgrzyma widzi wszystkie opublikowane pielgrzymki

- **Status:** Zatwierdzony
- **Data:** 2026-11-03
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-03), agent implementujący
- **Dotyczy:** `users.demo_all_pilgrimages`, reguły odczytu, konto demo pielgrzyma

## Kontekst

Konto demo pielgrzyma służy do pokazywania aplikacji pielgrzyma. Zgodnie z ADR-0026
zwykły użytkownik widzi tylko pielgrzymkę, do której został przypisany, więc demo
pokazywało treść jednej pielgrzymki. Do prezentacji potrzebny jest wgląd w plan,
mapę, ogłoszenia, kontakty i dokumenty **wszystkich opublikowanych** pielgrzymek,
bez nadawania uprawnień administratora i bez zmiany modelu przypisania.

## Rozważone alternatywy

- **Nadanie kontu demo pielgrzyma roli `admin` lub `is_superadmin`.**
  Odrzucone: zmienia interfejs na panel organizatora i daje prawo zapisu.
- **Wielokrotne przypisanie (`assigned_pilgrimages`).**
  Odrzucone: zmienia model ADR-0026 dla wszystkich kont.
- **Przypisanie demo do jednej pielgrzymki na raz (ręczna zmiana).**
  Odrzucone: nie pokazuje przełączania między pielgrzymkami.
- **Publiczny odczyt wszystkich treści.**
  Odrzucone: ujawniałby plan i mapę osobom bez konta (ADR-0026/0027).

## Decyzja

1. `users` dostaje pole `demo_all_pilgrimages` (bool, domyślnie `false`).
2. Reguły **odczytu** pielgrzymek i treści zależnych od pielgrzymki dostają gałąź:
   `@request.auth.demo_all_pilgrimages = true && pilgrimage.status = "published"`
   (dla dokumentów dodatkowo `is_published = true`). Nie dotyczy `participants`
   ani `users` — konto demo nie widzi danych osobowych innych osób.
3. Reguły zapisu pozostają bez zmian: konto demo (rola `user`) nie tworzy ani nie
   edytuje treści.
4. Pole ustawia wyłącznie hook `demoLogin.pb.js` dla konta demo pielgrzyma;
   zwykły użytkownik i administrator pielgrzymki nie mogą go zmienić (`users-guard`).
5. W aplikacji pielgrzyma działa dotychczasowy wybór pielgrzymki — lista zawiera
   teraz wszystkie opublikowane pielgrzymki.

## Konsekwencje

### Pozytywne

- Demo pokazuje pełny przepływ pielgrzyma dla każdej opublikowanej pielgrzymki.
- Żadne zwykłe konto nie zyskuje szerszego dostępu.

### Negatywne / koszty

- Kolejne kolekcje zależne od pielgrzymki muszą pamiętać o gałęzi demo w regule
  odczytu (test reguł to wychwyci).
- Konto demo pielgrzyma widzi wszystkie opublikowane treści; nie widzi szkiców.

## Powiązane

- [`0026-przydzial-kont-do-pielgrzymki.md`](0026-przydzial-kont-do-pielgrzymki.md)
- [`0027-publiczny-spiewnik-i-modlitwy.md`](0027-publiczny-spiewnik-i-modlitwy.md)
- [`../architecture/reguly-dostepu.md`](../architecture/reguly-dostepu.md)
