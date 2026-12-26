# ADR-0138: Domieszka oryginału po filtrze szumu

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie), agent (metoda)
- **Dotyczy:** `apps/broadcaster`, tryb lokalny, issue #870
- **Rozszerza:** [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), punkt 1

## Kontekst

Filtr DPDFNet sam ocenia szum co 10 ms, więc zna otoczenie bez ustawiania. Przy silnym hałasie razem z szumem zjada jednak części mowy, a Whisper gorzej znosi zniekształconą mowę niż trochę szumu. Potwierdzają to badania: filtr przed rozpoznawaniem mowy [pogorszył wynik we wszystkich 40 sprawdzonych układach](https://arxiv.org/abs/2512.17562) (4 modele, w tym Whisper), a dodanie z powrotem części oryginału [poprawia go bez uczenia modelu](https://arxiv.org/abs/2602.20967).

## Decyzja

1. Whisper dostaje dźwięk po filtrze z domieszką 35% oryginału.
2. Początek i koniec wypowiedzi wyznacza sam głos po filtrze, bez domieszki. Inaczej szum zasłania koniec zdania: przy silnym wietrze z 24 wypowiedzi robiło się 13 długich.
3. Oryginał czeka, aż filtr odda mowę z tej samej chwili (60 ms). Bez tego dwa przesunięte głosy dają echo i psują rozpoznawanie.
4. Gdy model filtra zawiedzie, domieszki nie ma i mowa idzie bez zmian.
5. Dotyczy każdego źródła dźwięku w trybie lokalnym. Na czystym dźwięku z miksera wynik się nie zmienia, więc osobny przełącznik dla mikrofonu nie jest potrzebny.

Dopasowanie do otoczenia robi sam filtr: ocenia szum od nowa co 10 ms. Domieszka nie musi się zmieniać, bo ta sama wartość jest najlepsza lub prawie najlepsza w każdym sprawdzonym hałasie.

## Pomiar

Błędne słowa na 418, 4 minuty mszy ze sztucznymi zakłóceniami ([opis pomiaru](../benchmarks/live-mass-broadcast.md)):

| Otoczenie                                          | Bez filtra    | Sam filtr (dotąd) | Filtr z domieszką |
| -------------------------------------------------- | ------------- | ----------------- | ----------------- |
| Czysty dźwięk                                      | 13            | 14                | **13**            |
| Wiatr lekki / średni / silny                       | 15 / 36 / 131 | 18 / 54 / 191     | **14 / 36 / 85**  |
| Tłum średni / silny                                | 63 / 255      | 208 / 399         | **60** / 284      |
| Trzaski lekkie / średnie / mocne z przesterowaniem | 16 / 43 / 169 | 12 / 57 / 183     | 23 / **32 / 142** |
| Organy średnie / głośne                            | 24 / 54       | 19 / 62           | 21 / **49**       |
| Pogłos silny                                       | 44            | 38                | **36**            |
| **Razem**                                          | **863**       | **1255**          | **795**           |

## Konsekwencje

### Pozytywne

- Przy wietrze, tłumie i trzaskach (średnich i silnych) błędów jest o 22–71% mniej niż dotąd. Przy głośnych organach o 21%, a przy pogłosie prawie bez zmian.
- Nadawca niczego nie ustawia, a zmiana otoczenia w trakcie mszy nie wymaga reakcji.
- Bez nowego modelu, zależności i dodatkowego opóźnienia. Liczy procesor.

### Negatywne / koszty

- W bardzo głośnym tłumie domieszka jest gorsza niż dźwięk bez filtra (284 błędy wobec 255), a przy lekkich trzaskach gorsza niż sam filtr (23 wobec 12, głównie przez jedno zgubione zdanie).
- Mocne trzaski i głośny tłum dalej psują rozpoznawanie. Tam pomoże mikrofon bliżej księdza albo dźwięk z miksera.
- Zakłócenia były sztuczne. Prawdziwy mikrofon w kościele trzeba jeszcze sprawdzić.
- Filtr opóźnia dźwięk o 60 ms, a nie o 20 ms, jak podaje ADR-0130: okno to 20 ms, a sieć dokłada 40 ms. Tak było już wcześniej; ta zmiana nic nie dodaje.

## Rozważone alternatywy

| Alternatywa                                  | Dlaczego odrzucona                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Siła domieszki zależna od zmierzonego szumu  | Od 20% do 50% wyniki są prawie takie same, więc nie ma czego dobierać.                                                   |
| Domieszka tylko wtedy, gdy filtr słyszy mowę | Filtr przycisza mowę właśnie w hałasie, więc domieszki brakowało tam, gdzie jest potrzebna (tłum: 45 błędów zamiast 27). |
| Domieszka także w wykrywaniu mowy            | Szum zasłania koniec zdania (punkt 2).                                                                                   |
| Bez filtra                                   | Gorzej przy silnym wietrze i trzaskach. Organy bez mowy wracałyby jako przypadkowe zdania (ADR-0130).                    |

## Powiązane

- [ADR-0136](0136-rozpoznawanie-z-poprzednim-fragmentem.md), issue #870
