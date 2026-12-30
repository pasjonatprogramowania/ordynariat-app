# ADR-0157: Lżejszy tłumacz przy braku pamięci i jedno rozpoznanie na procesorze

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/supertonic.rs`, `apps/broadcaster/src/models.rs`, `apps/broadcaster-desktop/src-tauri/src/lib.rs`, issue #970
- **Zmienia:** punkt 1 z [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md) dla procesora oraz progi RAM i zasadę pobierania z [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)
- **Uzupełnia:** [ADR-0142](0142-wiekszy-tlumacz-na-karcie.md)

## Kontekst

Bez karty graficznej tryb lokalny działa na granicy. Pomiar z #970 na prawdziwej mszy (Ryzen 7 6800H ograniczony do 4 rdzeni, od końca zdania do polskiego głosu): mediana 9,9–16,6 s i 3,4 GB RAM. Z jednym rozpoznaniem, tłumaczem Q4_K_M i liczbą wątków równą liczbie rdzeni: 5,8–5,9 s i 2,6 GB. Udziału samej liczby wątków nie zmierzono.

- Program wysyłał ten sam dźwięk dwa razy: raz po język, raz po tekst.
- Wątki liczono z wątków procesora, a nie z rdzeni, choć trzy silniki pracują naraz.
- Start wymagał 4,5 GB wolnego RAM-u. Komputer z 8 GB zwykle tyle nie ma.

`whisper-server` b5907 oddaje w `verbose_json` pole `language_probabilities` także przy ustalonym języku, o ile żądanie nie ma `no_language_probabilities` (sprawdzone w kodzie `examples/server/server.cpp`).

Test na ślepo, którego wymaga ADR-0142, wykonano po wdrożeniu. Wynik jest w sekcji „Pomiary po wdrożeniu”.

## Decyzja

1. **Na procesorze jest jedno rozpoznanie.** Program od razu pyta o tekst w języku mszy i bierze szanse języków z tej samej odpowiedzi. Drugi raz pyta tylko wtedy, gdy reguła z ADR-0145 wskaże inny język. Na karcie nic się nie zmienia.
2. **Rozpoznawanie i głos na procesorze mają najwyżej tyle wątków, ile jest rdzeni fizycznych**, i nie więcej niż 8. Na Macu liczą się rdzenie szybkie. Gdy system nie poda liczby rdzeni, zostaje liczba wątków procesora. `llama-server` już sam bierze rdzenie fizyczne.
3. **Próg RAM-u to suma modeli liczonych na procesorze i 500 MB zapasu**: rozpoznawanie 700 MB, głos 650 MB, tłumacz Q8 2300 MB albo Q4_K_M 1550 MB. Pełny zestaw rusza od 4,1 GB wolnego RAM-u, lżejszy od 3,3 GB.
4. **Tłumacz Q4_K_M działa tylko wtedy, gdy Q8 się nie mieści**, czyli tam, gdzie program odmówiłby startu. Dotyczy to także Maca z 8 GB. Okno mówi o tym przy liście modeli, a dziennik sesji ma zdarzenie `light_translator`. Gdy i lżejszy zestaw się nie mieści, program odmawia i radzi tryb online.
5. **Plik Q4_K_M (1,1 GB) pobiera się tylko tam, gdzie może się przydać**: gdy do progu pełnego zestawu brakuje pamięci albo zostaje mniej niż 2 GB zapasu. Zapas jest po to, żeby brak pliku nie wyszedł dopiero przed mszą.

## Konsekwencje

### Pozytywne

- Na 4 rdzeniach samo rozpoznanie 7 s mowy trwa 1,42 s zamiast 2,03 s.
- Komputer z 3,3–4,1 GB wolnego RAM-u uruchomi tryb lokalny zamiast odmówić.

### Negatywne / koszty

- Zdanie w innym języku niż msza trwa na procesorze dłużej niż dotąd, bo pierwszy tekst idzie do kosza.
- Lżejszy tłumacz tłumaczy inaczej niż pełny. Test na ślepo nie wykazał, że gorzej, ale oceniał go agent, a nie tłumacz.
- Komputer bez karty, który ma podczas pobierania mniej niż 6,1 GB wolnego RAM-u, pobiera o 1,1 GB więcej.
- Progi pochodzą z pomiaru na Windows. Na Macu ich nie zmierzono.

### Neutralne

- Na 2 rdzeniach żaden zestaw nie nadąża (19 s i rośnie). Tam zostaje tryb online.

## Pomiary po wdrożeniu (2026-12-30)

Kod z `master` z łatką pomiarową, która ustawia liczbę rdzeni. Ryzen 7 6800H ograniczony do 4 rdzeni, bez karty, zestaw lekki (Whisper small, Hy-MT2 Q4_K_M, Supertonic).
Czas od końca zdania do początku polskiego głosu.

**40 minut prawdziwej mszy od 27:00:** 262 fragmenty, 261 zagranych, 1 bez mowy, 0 zgubionych. Mediana 5,5 s, 95% zdań do 10,4 s,
najgorsze 18,5 s. Modele i program zajęły najwyżej 3,4 GB pamięci fizycznej (4,0 GB prywatnej). To tyle, ile próg startu lżejszego zestawu (3,3 GB), więc zapas 500 MB trzeba sprawdzić na komputerze z 8 GB. Inne programy używały średnio 10% procesora.

| Minuty | Udział mowy | Najmniejsze | Mediana | Największe |
| --- | --- | --- | --- | --- |
| 0–5 | 73% | 3,6 s | 4,5 s | 9,1 s |
| 5–10 | 85% | 3,4 s | 5,5 s | 10,7 s |
| 10–15 | 26% | 3,8 s | 4,9 s | 9,3 s |
| 15–20 | 21% | 3,7 s | 4,6 s | 18,2 s |
| 20–25 | 5% | 4,9 s | 8,2 s | 15,7 s |
| 25–30 | 60% | 4,2 s | 5,7 s | 7,9 s |
| 30–35 | 54% | 2,6 s | 7,5 s | 18,5 s |
| 35–40 | 18% | 3,5 s | 7,5 s | 11,9 s |

Nie widać stałego narastania: zaległość znika w przerwach, a pojedyncze zdania po 35. minucie mają znowu 3,5–3,9 s.
Trend całego przebiegu jest jednak dodatni (+0,73 s na 10 minut), a mediany kolejnych ćwiartek zdań to 4,6, 5,4, 5,2 i 7,1 s.
Przyczyny wyższej ostatniej ćwiartki nie ustalono, więc warunek „bez wzrostu” z #970 nie jest w pełni potwierdzony.
Wcześniejszy przebieg, przy innych programach zajmujących średnio 29% procesora, miał medianę 6,9 s i 4 zgubione zdania.

**Test na ślepo Q8 i Q4_K_M:** 530 zdań z czterech zbiorów, 416 przetłumaczonych różnie. Do oceny wylosowano po 40 z każdego zbioru, razem 160.
Kolejność w parze była losowa, a klucz otwarto po ocenie. Oceniał agent (Claude Opus 5.6), zgodnie z samym sobą w 12 z 12 powtórzonych par (8 z nich to „bez różnicy”).

| Lepszy Q8 | Lepszy Q4_K_M | Bez różnicy |
| --- | --- | --- |
| 24 | 29 | 107 |

Test nie wykrył różnicy (test znaków, p = 0,58), co nie dowodzi, że jakość jest równa. Największą przewagę Q4_K_M miał w jednym zbiorze: 14 do 6 (p = 0,12). Q4_K_M liczył te same zdania 457 s, Q8 772 s.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Q4_K_M na każdym komputerze bez karty | W chwili decyzji jakość nie była sprawdzona. Po teście na ślepo można to rozważyć w nowym ADR. |
| Pobieranie Q4_K_M wszędzie | 1,1 GB więcej na komputerach, które go nie użyją. |
| Whisper small Q8 | Zysk 0,2 GB RAM-u i podobny czas; inny tekst w 1 z 6 fragmentów. |

## Powiązane

- Issues: #970, #969, #959, #968
