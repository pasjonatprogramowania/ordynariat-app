# Zgłoszenie incydentu — wpis do rejestru

> **Szablon.** Wypełnij wszystkie sekcje. Nie wpisuj danych osobowych uczestników —
> wystarczą identyfikatory, kategorie i liczby. Wypełniony plik trafia do rejestru
> ([`../incydenty.md`](../incydenty.md) § 5), a nie do repozytorium z prawdziwymi danymi.

## Id incydentu

`INC-RRRR-NNN`

## Data wykrycia

`[wymagane: RRRR-MM-DD GG:MM UTC]`

## Data wystąpienia

`[wymagane: RRRR-MM-DD GG:MM UTC; jeśli nieznana — „nie ustalono"]`

## Opis

`[Co się stało, w jakich okolicznościach, jaki system i jakie funkcje. Bez danych
osobowych. Maksymalnie 10 zdań.]`

## Kategorie danych

- [ ] dane identyfikacyjne (imię, nazwisko)
- [ ] dane kontaktowe (e-mail, telefon, adres)
- [ ] data urodzenia / PESEL
- [ ] dane o zdrowiu (art. 9 RODO)
- [ ] dane o wizerunku
- [ ] dane dostępowe (token, sesja, skrót IP)
- [ ] inne: `[wpisz]`

## Liczba osób

`[liczba albo przedział, np. „1", „2–10", „nie ustalono". Nie wpisuj listy osób.]`

## Ryzyko

| Pytanie | Odpowiedź |
| --- | --- |
| Czy dane były zaszyfrowane lub nieczytelne? | `[tak / nie / częściowo]` |
| Czy osoby można zidentyfikować? | `[tak / nie / przy dodatkowych danych]` |
| Czy dane trafiły do osób nieuprawnionych? | `[tak / nie / nie wiadomo]` |
| Możliwe skutki dla osób | `[krótki opis]` |
| Poziom ryzyka | `[niskie / średnie / wysokie]` |

## Zgłoszenie do organu nadzorczego

- **Czy zgłoszono:** `[tak / nie]`
- **Data i godzina zgłoszenia (UTC):** `[wymagane przy „tak"]`
- **Numer zgłoszenia:** `[jeżeli nadany]`
- **Uzasadnienie decyzji (przy „nie"):** `[wymagane]`

## Zawiadomienie osób

- **Czy poinformowano osoby:** `[tak / nie / nie dotyczy]`
- **Data i godzina (UTC):** `[wymagane przy „tak"]`
- **Liczba poinformowanych osób:** `[liczba]`
- **Kanał:** `[e-mail / telefon / list]`
- **Uzasadnienie (przy „nie"):** `[wymagane]`

## Działania

| Data i godzina (UTC) | Działanie | Wykonał (rola) | Dowód |
| --- | --- | --- | --- |
| `[wymagane]` | `[powstrzymanie / dowody / rotacja / blokada]` | `[rola]` | `[ścieżka do dowodu, bez danych osobowych]` |

## Zadanie naprawcze

- **Issue:** `#` `[wymagane; bez issue incydent nie może zostać zamknięty]`
- **Opis poprawki:** `[co zostanie zmienione, żeby incydent się nie powtórzył]`
- **Termin:** `[data]`
- **Weryfikacja:** `[test, który failuje przed poprawką i przechodzi po niej]`

## Data zamknięcia

- **Data i godzina zamknięcia (UTC):** `[wymagane]`
- **Zamknął (rola):** `[administrator danych]`
- **Uwagi:** `[opcjonalnie]`

## Metadane prowadzenia

| Pole | Wartość |
| --- | --- |
| Wykrył / źródło | `[rola + alert / zgłoszenie / audyt]` |
| Koordynator incydentu | `[rola]` |
| Data i godzina decyzji o zgłoszeniu (UTC) | `[wymagane]` |
| Osoba decyzyjna | `[administrator danych — rola]` |
| Link do post-mortem | `[ścieżka lub issue]` |
