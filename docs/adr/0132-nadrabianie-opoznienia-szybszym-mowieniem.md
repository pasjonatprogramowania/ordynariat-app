# ADR-0132: Nadrabianie opóźnienia szybszym mówieniem

- **Status:** Zatwierdzony
- **Data:** 2026-12-25
- **Decydenci:** właściciel (cel: nadrabiać zaległość szybszym czytaniem), agent (sposób wdrożenia, zaakceptowany 2026-12-25)
- **Dotyczy:** `apps/broadcaster`, issue #672
- **Rozszerza:** [ADR-0121](0121-rownolegly-potok-tlumaczenia-nadawcy.md), [ADR-0124](0124-tlumaczenie-mowa-na-mowe-gemini.md)

## Kontekst

Gdy tłumaczenie trwa dłużej niż oryginał, dźwięk zbiera się w buforze wyjścia i opóźnienie rośnie.
Do tej pory jedyną obroną był limit 10 s: po jego przekroczeniu przepadała najstarsza mowa.

## Decyzja

1. Gdy w buforze czeka ponad 3 s mowy, głos przyspiesza. Od 7 s mówi o 25% szybciej, a pomiędzy tempo rośnie płynnie.
2. Wysokość głosu się nie zmienia. Wycinamy z mowy kawałki 5–20 ms, dobrane tak, żeby fala po obu stronach pasowała, i łączymy je przejściem 10 ms.
3. Poniżej 3 s dźwięk idzie bez żadnej zmiany.
4. Mechanizm działa w `Pacer`, więc obejmuje tryb trzech modeli i tryb mowa na mowę.
5. Limit 10 s zostaje jako ostatnia obrona.

## Konsekwencje

### Pozytywne

- Przy zaległości słuchacz dostaje całą treść, a nie dziury.
- Bez nowych zależności i bez zauważalnego obciążenia procesora.

### Negatywne / koszty

- Bardzo długie pojedyncze zdanie (ponad 3 s dźwięku w buforze) też zaczyna się nieco szybciej, choć nic za nim nie czeka.
- Mechanizm nie pomoże, gdy to same modele nie nadążają. Wtedy trzeba szybszych modeli.

### Neutralne

- Opóźnienie odtwarzacza w przeglądarce to osobna sprawa (#866).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Parametr szybkości w modelu głosu | Chatterbox i modele mowa na mowę go nie mają. |
| Odtwarzanie z wyższą częstotliwością | Podnosi wysokość głosu. |
| Samo wyrzucanie zdań | Ginie treść. |

## Powiązane

- [ADR-0131](0131-dzwiek-24-khz-do-sluchacza.md), issues #672, #866
