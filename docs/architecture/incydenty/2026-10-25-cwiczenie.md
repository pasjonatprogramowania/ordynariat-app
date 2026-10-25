# Ćwiczenie procedury incydentowej - 2026-10-25

> **Dane fikcyjne.** Ćwiczenie wykonane na lokalnym środowisku testowym
> (`127.0.0.1:8105`), bez wysyłania czegokolwiek na zewnątrz. Nie dotyczy
> rzeczywistych uczestników ani produkcji.

## Scenariusz

Błędna reguła dostępu do kolekcji `participants` (`listRule` i `viewRule`
ustawione na `""`) przez krótki czas pozwala anonimowemu użytkownikowi odczytać
rekord uczestnika innej osoby. Celem ćwiczenia jest sprawdzenie, czy zespół
potrafi wykryć wyciek, zabezpieczyć dowody, ocenić ryzyko i przywrócić regułę
w czasie krótszym niż 72 godziny.

## Przebieg (UTC)

| Godzina | Zdarzenie | Źródło |
| --- | --- | --- |
| 2026-10-25T13:56:51.354Z | Wprowadzenie błędnej reguły w kopii bazy | `PATCH /api/collections/participants` (superuser, środowisko testowe) |
| 2026-10-25T13:56:51.407Z | Potwierdzenie dostępu anonimowego do cudzego rekordu (`totalItems = 1`) | żądanie bez Authorization |
| 2026-10-25T13:56:51.434Z | Decyzja: ryzyko wysokie, powstrzymanie i przywrócenie reguły | koordynator (symulacja) |
| 2026-10-25T13:56:51.434Z | Przywrócenie oryginalnych reguł; ponowny test anonimowy `totalItems = 0` | `PATCH` + żądanie kontrolne |

Czas od wykrycia do decyzji: **27 ms** (środowisko lokalne; na produkcji
decyduje człowiek, ale procedura jest wykonalna).

## Ocena ryzyka (wypełniona)

| Pytanie | Odpowiedź |
| --- | --- |
| Kategorie danych | imię, nazwisko, e-mail, telefon, status zapisu (dane zwykłe) |
| Liczba osób | 1 (rekord fikcyjny) |
| Czy dane były zaszyfrowane | nie w tranzycie lokalnym; produkcja wymusza HTTPS |
| Czy da się zidentyfikować osoby | tak |
| Czy dane trafiły do osób nieuprawnionych | tak (symulacja) |
| Ryzyko szkody | wysokie (lista uczestników) |
| Czy naruszenie trwa | nie - powstrzymane przed decyzją |

## Decyzja

- Zgłoszenie do organu: **tak w scenariuszu produkcyjnym** (ryzyko wysokie),
  w ćwiczeniu **nie wysłano** żadnego zgłoszenia.
- Zawiadomienie osób: **tak w scenariuszu produkcyjnym**; w ćwiczeniu dane fikcyjne.
- Wpis do rejestru: to jest zapis ćwiczenia, nie rzeczywisty incydent.

## Wnioski

1. Zmiana reguły przez API/panel jest natychmiast widoczna - dlatego każde
   użycie panelu `/_/` jest incydentem procesu i wymaga wpisu.
2. Test kontrolny po przywróceniu reguły (anonim widzi 0 rekordów) jest
   obowiązkowym dowodem powstrzymania.
3. Należy utrzymywać `dump-rules.mjs --check` w CI - różnica reguł bez
   aktualizacji dokumentu jest sygnałem alarmowym.
4. Ćwiczenie nie ujawniło braków w logach: `access_logs` i `security_events`
   wystarczają do odtworzenia zakresu (przy realnym incydencie należy
   zabezpieczyć logi Caddy i API **przed** rotacją sekretów).

## Zadania naprawcze

| # | Działanie | Właściciel (rola) | Issue | Termin | Weryfikacja |
| --- | --- | --- | --- | --- | --- |
| 1 | Utrzymać test `penetration.test.mjs` i `dump-rules --check` w CI | koordynator | `#R-11` | przed produkcją | zielony CI |
| 2 | Przeprowadzić ćwiczenie na kopii stagingowej z prawdziwą procedurą eskalacji | administrator danych | `#R-13` | przed sezonem | wpis w rejestrze ćwiczeń |
