# ADR-0142: Większy tłumacz Hy-MT3 7B na karcie graficznej

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie porównania, zasada doboru modeli), agent (wybór wariantu)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, `infra/models`, issue #889
- **Zmienia:** model tłumaczenia z [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md) i podział pamięci z [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)

## Kontekst

W próbie generalnej najsłabiej wypadły czytania i kazanie. Hy-MT2 1,8B gubił sens („ubrała go w skórzane skarpetki” zamiast „owinęła Go w pieluszki”). Tekstów czytań nigdy nie będzie przed mszą.

Porównanie na ślepo z 2026-12-26 (RTX 3070 Ti 8 GB, temperatura 0; oceniał osobny model, kolejność wersji losowa):

| Model | Próba generalna, 120 trudniejszych zdań: dobre / drobny błąd / zły sens | Inne teksty, 100 zdań: dobre / drobny błąd / zły sens | Czas tłumaczenia | Pamięć karty |
| --- | --- | --- | --- | --- |
| Hy-MT2 1,8B Q8 (dotychczasowy) | 61 / 31 / 28 | 36 / 42 / 22 | średnio 0,2 s | 2,2 GB |
| Hy-MT3 1,8B Q8 | 66 / 35 / 19 | – | średnio 0,2 s | 2,2 GB |
| Hy-MT3 7B Q4_K_M | 92 / 23 / 5 | – | mediana 0,4 s | 5,5 GB |
| Hy-MT3 7B IQ2 | 91 / 26 / 3 | 78 / 19 / 3 | mediana 0,4–0,5 s | 4,4 GB, a z kontekstem 1024: 4,0 GB |

- 7B IQ2 ma mniej zdań o złym sensie niż dotychczasowy model o 13–28 punktów procentowych w próbie generalnej i o 10–27 w innych tekstach (przedziały 95%).
- Mocniejsza kwantyzacja nie pogorszyła 7B w mierzalny sposób: różnica IQ2 i Q4_K_M mieści się w błędzie pomiaru. Rozmiar modelu dał więcej niż dokładność zapisu wag.
- Ograniczenia: jedna rodzina modeli, jedna msza i zestaw tekstów, oceny bez udziału człowieka. 7B dostawał w tym teście polecenie po chińsku, a mały model polecenie aplikacji (bez słowniczka po angielsku). Osobny test na ślepo nie wykazał, żeby język polecenia zmieniał jakość 7B: na 102 różniących się zdaniach chińskie było lepsze w 15, a gorsze w 14. Zostaje polecenie aplikacji.

## Decyzja

### Zasada doboru modeli lokalnych (właściciel, 2026-12-26)

Zawsze wybieramy **największy i najnowszy model, który mieści się na urządzeniu, także mocno skwantyzowany**, zamiast mniejszego w dokładniejszym zapisie. Mniejszy model wybieramy tylko, gdy:

- większy nie mieści się obok pozostałych silników albo nie nadąża za mszą,
- albo test na ślepo na zdaniach z mszy pokaże, że po kwantyzacji jest gorszy.

Każdy nowy model przechodzi taki test, zanim trafi do aplikacji.

### Tłumaczenie

1. Gdy na karcie zmieszczą się rozpoznawanie, głos i `Hy-MT3-7B-IQ2`, tłumaczy ten model. Kontekst ma 1024 tokeny: wypowiedź z poleceniem mieści się w nim z zapasem.
2. W innym wypadku zostaje Hy-MT2 1,8B, na karcie albo na procesorze, jak dotąd. Tak samo na Macu, bo tam nie znamy ilości wolnej pamięci.
3. Po awarii 7B wstaje raz jeszcze na karcie, jeśli jest na nią miejsce. Gdy to nie pomoże, zastępuje go mały model na procesorze (dotychczasowy zapas).
4. Dla dużego modelu zapas wolnej pamięci karty to 100 MB zamiast 1 GB, więc rusza od 7200 MB wolnej pamięci (na Linuksie od 6200 MB, bo rozpoznawanie mowy działa tam na procesorze). W próbie trwającej 45 minut trzy silniki zajęły najwyżej 7087 MB, a system zostawia na karcie 8 GB ok. 7300 MB. Większy zapas wykluczyłby ten model.
5. Gdy inny program zajmie pamięć karty, Windows nie zgłasza błędu, tylko zwalnia silniki: w próbie tłumaczenie trwało 4,2 s zamiast 0,4 s na zdanie. Po trzech odpowiedziach z rzędu dłuższych niż 2,5 s, przed następnym zdaniem, tłumacz zwalnia kartę i do końca mszy pracuje jako mały model na procesorze (ok. 1,3 s).
6. Szablon rozmowy bierzemy z serwera (`/apply-template`), bo 7B i 1,8B mają różne szablony.
7. Aplikacja pobiera oba modele tłumaczenia. Duży pobiera się ostatni. Gdy go nie ma na dysku, tłumaczy mały, a start nie jest blokowany.

## Konsekwencje

### Pozytywne

- Kilka razy mniej zdań o złym sensie, bez przygotowań przed mszą i bez trenowania.

### Negatywne / koszty

- Pobieranie większe o 3,9 GB na każdym komputerze, także na Macu i bez karty, gdzie 7B się nie uruchomi.
- Tłumaczenie w próbie trwającej 45 minut trwało 0,34 s zamiast 0,17 s (mediana). Od słowa do głosu mija 6,2 s zamiast 6,1 s.
- Na karcie 8 GB zostaje mało wolnej pamięci: przed mszą trzeba zamknąć gry i inne programy, które używają karty.

### Neutralne

- Dotrenowanie modelu (#889) czeka na błędy, które zostaną po próbie na żywo.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Część warstw 7B w RAM-ie | 28 warstw na karcie: 1,0 s i tylko 0,5 GB zysku; 24 warstwy: 1,8 s. |
| Podpowiedź „to jest msza” w poleceniu | Bez pewnej różnicy w obu modelach. |
| Hy-MT3 1,8B | Poprawa na granicy błędu pomiaru, a większy model się mieści. |
| Q4_K_M | Nie mieści się obok głosu na 8 GB, a nie jest lepszy od IQ2. |

## Powiązane

- [ADR-0133](0133-dopisywanie-dalszego-ciagu-zdania.md), issue #889
