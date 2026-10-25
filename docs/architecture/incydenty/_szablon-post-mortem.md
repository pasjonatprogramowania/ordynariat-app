# Post-mortem incydentu

> **Szablon.** Wypełnij w ciągu 14 dni od zamknięcia fazy powstrzymywania.
> Post-mortem jest bezstronne: szukamy przyczyny w systemie i procesie, nie winnego.
> Bez danych osobowych uczestników — używaj identyfikatorów i liczb.

## Metadane

| Pole | Wartość |
| --- | --- |
| ID incydentu | `INC-RRRR-NNN` |
| Data i godzina wykrycia (UTC) | `[wymagane]` |
| Data i godzina zamknięcia (UTC) | `[wymagane]` |
| Koordynator | `[rola]` |
| Uczestnicy analizy | `[role]` |
| Poziom ryzyka | `[niskie / średnie / wysokie]` |
| Czy zgłoszono do organu | `[tak / nie — data]` |
| Czy poinformowano osoby | `[tak / nie — data]` |

## Streszczenie

`[5–10 zdań: co się stało, jaki był wpływ, jak wykryto, jak powstrzymano, co zmieniamy.]`

## Oś czasu

| Data i godzina (UTC) | Zdarzenie | Źródło |
| --- | --- | --- |
| `[wymagane]` | `[wykrycie / alert / zgłoszenie]` | `[log / osoba / monitoring]` |
| `[wymagane]` | `[powstrzymanie]` | `[działanie]` |
| `[wymagane]` | `[zabezpieczenie dowodów]` | `[ścieżka]` |
| `[wymagane]` | `[decyzja o zgłoszeniu]` | `[administrator danych]` |
| `[wymagane]` | `[zawiadomienie osób, jeśli dotyczy]` | `[kanał]` |
| `[wymagane]` | `[zamknięcie]` | `[administrator danych]` |

## Przyczyna źródłowa

`[Nie „błąd człowieka". Dlaczego system, reguła, test lub proces pozwolił na błąd?
Np. „Reguła dostępu do participants nie filtrowała po pielgrzymce; test negatywny
nie obejmował tej kolekcji."]`

## Wykrycie

| Pytanie | Odpowiedź |
| --- | --- |
| Jak wykryto? | `[alert / zgłoszenie / audyt / przypadek]` |
| Czy alert zadziałał? | `[tak / nie / nie było alertu]` |
| Czas od wystąpienia do wykrycia | `[czas]` |
| Co utrudniło wykrycie? | `[brak logu / brak alertu / szum]` |

## Reakcja

| Pytanie | Odpowiedź |
| --- | --- |
| Czy powstrzymanie było szybkie? | `[tak / nie — dlaczego]` |
| Czy dowody były kompletne? | `[tak / nie — czego brakowało]` |
| Czy decyzja o zgłoszeniu mieściła się w 72 h? | `[tak / nie — dlaczego]` |
| Czy szablony były użyteczne? | `[tak / nie — co poprawić]` |

## Co zadziałało

- `[konkret, nie ogólnik]`

## Co nie zadziałało

- `[konkret, nie ogólnik]`

## Zadania naprawcze

| # | Działanie | Właściciel (rola) | Issue | Termin | Weryfikacja |
| --- | --- | --- | --- | --- | --- |
| 1 | `[wymagane]` | `[rola]` | `#` | `[data]` | `[test / dokument]` |
| 2 | `[opcjonalne]` | `[rola]` | `#` | `[data]` | `[test / dokument]` |

**Zasada:** incydent nie może zostać zamknięty bez co najmniej jednego zadania
naprawczego z numerem issue. Incydent otwarty dłużej niż 90 dni bez zadania
naprawczego wymaga eskalacji do administratora danych.

## Wnioski dla dokumentacji

- [ ] Aktualizacja [`../incydenty.md`](../incydenty.md) (procedura, źródła detekcji)
- [ ] Aktualizacja [`../operacje.md`](../operacje.md) (alerty, runbook)
- [ ] Aktualizacja [`../rodo.md`](../rodo.md) (rejestr, ryzyko, retencja)
- [ ] Aktualizacja [`../sekrety.md`](../sekrety.md) (rotacja, blast radius)
- [ ] Wpis w rejestrze ćwiczeń (jeżeli wniosek dotyczy ćwiczenia)

## Zatwierdzenie

| Rola | Data | Podpis / akceptacja |
| --- | --- | --- |
| Koordynator incydentu | `[data]` | `[tak]` |
| Administrator danych | `[data]` | `[tak]` |

## Wymagane pola rejestru

| Pole | Wartość |
| --- | --- |
| Data wykrycia | `[RRRR-MM-DD HH:MM UTC]` |
| Data wystąpienia | `[RRRR-MM-DD HH:MM UTC]` |
| Opis | `[streszczenie]` |
| Kategorie danych | `[lista]` |
| Liczba osób | `[liczba]` |
| Ryzyko | `[niskie / średnie / wysokie]` |
| Zgłoszenie do organu | `[tak + data / nie]` |
| Zawiadomienie osób | `[tak + data / nie]` |
| Działania | `[lista]` |
| Zadanie naprawcze | `[#issue]` |
| Data zamknięcia | `[RRRR-MM-DD]` |
