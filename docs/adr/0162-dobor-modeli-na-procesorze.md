# ADR-0162: Dobór modeli na procesorze według pomiarów, rdzeni i RAM-u

- **Status:** Proponowany
- **Data:** 2026-12-30
- **Decydenci:** właściciel produktu (kierunek i jakość głosu, rozmowa 2026-12-30), agent; akceptacja w PR
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/supertonic.rs`, `apps/broadcaster-desktop/src-tauri/src/lib.rs`, `apps/broadcaster-desktop/src-tauri/src/broadcast.rs`, issue #1004
- **Zmienia:** punkty 4 i 5 z [ADR-0157](0157-lzejszy-tlumacz-i-jedno-rozpoznanie-na-procesorze.md), punkt 4 z [ADR-0158](0158-tlumacz-na-zintegrowanej-grafice.md)
- **Uzupełnia:** [ADR-0160](0160-cohere-nano-na-procesorze.md)

## Kontekst

O modelach na procesorze decydował tylko wolny RAM. Komputer z dużym RAM-em dostawał pełnego tłumacza i mówił później, niż musiał. Głos miał stałą liczbę kroków.

Najczęstsze komputery według ankiety Steam: Windows 8 rdzeni (29%), 6 (28%), 4 (12%), 2 (3%); Mac 10 rdzeni (36%) i 8 (33%). RAM: 16 GB 41%, 32 GB 37%, 8 GB 7%.

Test na ślepo z ADR-0157 (160 zdań) nie wykrył różnicy jakości między tłumaczem Q8 i Q4_K_M: Q8 lepszy 24 razy, Q4_K_M 29 razy, bez różnicy 107 razy (p = 0,58).

## Decyzja

1. **Na procesorze zawsze tłumaczy Hy-MT2 Q4_K_M**, niezależnie od rdzeni i RAM-u. Jest szybszy w każdym pomiarze i zajmuje o 0,8 GB RAM-u mniej, a test na ślepo nie wykazał, że tłumaczy gorzej. Grafika zintegrowana (przełącznik z ADR-0158) używa tego samego pliku.
2. **Komputer bez karty pobiera tylko Q4_K_M** (1,1 GB zamiast 1,9 GB). Tłumacze na kartę zostają na liście, gdy komputer ma kartę.
3. **Gdy pliku Q4_K_M nie ma, a Q8 jest na dysku i mieści się w RAM-ie, tłumaczy Q8.** Dzięki temu aktualizacja bez sieci nie zatrzyma mszy. Tak samo karta podłączona później: gdy jej tłumacza nie ma na dysku, tłumaczy procesor. Q8 zostaje na procesorze także wtedy, gdy karta zawiedzie w trakcie mszy i przejmie po niej procesor.
4. **Jakość głosu zależy od rdzeni fizycznych:**

   | Rdzenie fizyczne   | Kroki głosu |
   | ------------------ | ----------- |
   | 6 i więcej         | 8           |
   | do 5 albo nieznane | 5           |

   Na Macu liczą się rdzenie szybkie. Zdanie, które czekało w kolejce, ma zawsze 5 kroków, żeby zaległość malała.

5. **Nigdy mniej niż 5 kroków.** Właściciel ocenił próbki: 3 kroki złe, 4 słabe, od 5 dobre.
6. **Liczba rdzeni nigdy nie zatrzymuje programu.** Zatrzymuje go tylko brak RAM-u: poniżej 3,3 GB wolnego program odmawia i radzi tryb online, jak dotąd.
7. **Nie dzielimy wątków między silniki.** Każdy podział był wolniejszy niż oddanie wszystkim wszystkich rdzeni.
8. Dziennik sesji zapisuje liczbę rdzeni i to, czy tłumaczy lżejszy model (pole `processor`).

| Komputer bez karty      | Rozpoznawanie | Tłumacz | Głos    | Wolny RAM  |
| ----------------------- | ------------- | ------- | ------- | ---------- |
| 2–5 rdzeni, od 8 GB     | Cohere Nano   | Q4_K_M  | 5 kroków | od 3,3 GB |
| 6 rdzeni i więcej       | Cohere Nano   | Q4_K_M  | 8 kroków | od 3,3 GB |
| za mało wolnego RAM-u   | tryb online   |         |         |            |

## Pomiary (2026-12-30)

Ryzen 7 6800H, proces ograniczony do podanej liczby rdzeni, bez karty. Cały tor na 4 minutach prawdziwej mszy, 47 zdań. Czas od końca zdania do polskiego głosu. Żaden przebieg nie zgubił zdania.

| Rdzenie | Tłumacz | Kroki głosu | Mediana | 95% zdań | Najgorsze | RAM    |
| ------- | ------- | ----------- | ------- | -------- | --------- | ------ |
| 2       | Q4_K_M  | 5           | 4,4 s   | 8,3 s    | 9,2 s     | 2,1 GB |
| 4       | Q4_K_M  | 5           | 2,8 s   | 6,4 s    | 7,4 s     | 2,1 GB |
| 4       | Q4_K_M  | 8           | 3,2 s   | 7,1 s    | 8,5 s     | 2,1 GB |
| 4       | Q8      | 5           | 3,7 s   | 7,8 s    | 9,0 s     | 2,9 GB |
| 6       | Q4_K_M  | 5           | 2,6 s   | 6,1 s    | 6,7 s     | 2,1 GB |
| 6 | Q4_K_M | 8 | 3,4 s | 7,2 s | 8,0 s | 2,1 GB |
| 6       | Q8      | 5           | 3,4 s   | 7,1 s    | 8,5 s     | 2,9 GB |
| 6       | Q8      | 8           | 3,8 s   | 8,0 s    | 9,1 s     | 2,9 GB |
| 8       | Q4_K_M  | 8           | 2,9 s   | 7,0 s    | 8,0 s     | 2,1 GB |
| 8       | Q8      | 5           | 3,5 s   | 6,9 s    | 8,6 s     | 2,9 GB |
| 8       | Q8      | 8           | 3,7 s   | 8,4 s    | 9,2 s     | 2,9 GB |

Podział wątków między rozpoznawanie, tłumacza i głos zamiast wszystkich dla każdego: na 2 rdzeniach 5,1 s zamiast 4,4 s, na 4 rdzeniach 3,1–3,5 s zamiast 2,8 s, na 6 rdzeniach 4,4 s zamiast 3,8 s, na 8 rdzeniach 4,1 s zamiast 3,7 s.

Drugi fragment tej samej mszy, 4 minuty, 16 dłuższych zdań (mediana 5 s mowy zamiast 3,6 s). Przy tak małej liczbie zdań kolumna „95%” równałaby się najgorszemu, więc jej nie ma.

| Rdzenie | Tłumacz | Kroki głosu | Mediana | Najgorsze | RAM |
| --- | --- | --- | --- | --- | --- |
| 2 | Q4_K_M | 5 | 5,5 s | 12,3 s | 2,0 GB |
| 4 | Q4_K_M | 5 | 4,1 s | 10,8 s | 2,0 GB |
| 4 | Q4_K_M | 8 | 4,7 s | 11,2 s | 2,0 GB |
| 4 | Q8 | 5 | 4,8 s | 10,8 s | 2,8 GB |
| 6 | Q4_K_M | 5 | 3,4 s | 10,2 s | 2,0 GB |
| 6 | Q4_K_M | 8 | 4,2 s | 10,8 s | 2,0 GB |
| 8 | Q4_K_M | 8 | 4,2 s | 10,6 s | 2,0 GB |
| 8 | Q8 | 8 | 4,6 s | 11,0 s | 2,8 GB |

Oba fragmenty mówią to samo: Q4_K_M ma medianę niższą o 0,4–0,9 s, a 8 kroków głosu kosztuje z nim 0,4–0,8 s. Próg 6 rdzeni to wybór między jakością a czasem, a nie granica, od której 8 kroków nic nie kosztuje. Na 6 rdzeniach z 8 krokami mediana wyniosła 3,4 i 4,2 s, a na 4 rdzeniach z 5 krokami 2,8 i 4,1 s. Inne programy zajmowały średnio od 7 do 23% procesora.

20 minut tej samej mszy bez przerwy, 4 rdzenie, Q4_K_M, 5 kroków: 165 zdań zagranych, żadne nie zginęło. Mediana 3,0 s, 95% zdań do 6,4 s, najgorsze 7,8 s, RAM 2,4 GB. Mediany kolejnych ćwiartek: 2,9, 3,0, 3,3 i 3,0 s, więc zaległość nie rosła. Dwa fragmenty program pominął, bo nie był pewien, czy to mowa.

## Konsekwencje

### Pozytywne

- Każdy komputer bez karty mówi szybciej (mediana o 0,4–0,9 s), zajmuje o 0,8 GB RAM-u mniej i pobiera o 0,8 GB mniej.
- Wszystkie komputery bez karty mają ten sam zestaw modeli, więc jest jedna ścieżka do testowania.

### Negatywne / koszty

- To odstępstwo od zasady „największy model, który się mieści” z ADR-0142. Test na ślepo oceniał agent, a nie tłumacz, i brak wykrytej różnicy nie dowodzi, że jakość jest równa.
- Q4_K_M na grafice zintegrowanej nie był zmierzony. Próg RAM-u zostaje z ADR-0158, policzony dla większego Q8.
- Kto ma już pobrany tylko Q8, pobierze dodatkowo 1,1 GB. Stary plik zostaje na dysku.
- Pomiary są z jednego procesora z wyłączonymi rdzeniami. Stary komputer z tą samą liczbą rdzeni jest wolniejszy; pokaże to „Sprawdź komputer”. Na Macu ani na prawdziwym słabym komputerze nie mierzono.

### Neutralne

- Kto ma kartę graficzną z miejscem na tłumacza, nie zobaczy różnicy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Q8 od 8 rdzeni, Q4_K_M niżej | Wolniejszy o 0,4–0,8 s, większy, a różnicy jakości nie wykryto. |
| Trzy profile i automatyczne schodzenie na lżejszy po próbie komputera | Zbudowane i wycofane: przy jednym tłumaczu zostaje tylko wybór 5 albo 8 kroków, a zdanie z kolejki i tak ma 5. |
| Profile na nazwy procesorów | Lista stale by się starzała. |
| Zmiana modeli w trakcie mszy | Wczytywanie trwa kilka sekund i zabiera RAM właśnie wtedy, gdy go brakuje. |
| Stały podział wątków | Wolniejszy w każdym pomiarze. |

## Powiązane

- Issue #1004, #970
