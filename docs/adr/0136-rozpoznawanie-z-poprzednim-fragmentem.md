# ADR-0136: Whisper słyszy fragment razem z poprzednim

- **Status:** Proponowany
- **Data:** 2026-12-25
- **Decydenci:** właściciel (zlecenie: poprawić źle usłyszane słowa), agent (sposób, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, tryb lokalny, issue #672
- **Rozszerza:** [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), [ADR-0133](0133-dopisywanie-dalszego-ciagu-zdania.md)

## Kontekst

Aplikacja tnie mowę na krótkie fragmenty, często w środku zdania. Samotne słowo bez sąsiadów bywa źle słyszane: „dignes” jako „dînia”, „dans la salle commune” jako „dans la salle connue”, „cet enfant” jako „cette enchantée”.
Filtr szumu nie jest przyczyną: bez niego błędów jest tyle samo.

## Decyzja

1. Whisper dostaje dźwięk poprzedniego fragmentu razem z nowym. Do tłumaczenia idą tylko słowa, które doszły.
2. Granicę znajdujemy, dopasowując poprzedni tekst do początku nowego (odległość edycyjna na słowach). Gdy różni się więcej niż 34% słów, granica jest niejednoznaczna albo nic nie doszło, rozpoznajemy sam nowy fragment, tak jak dotąd.
3. Dokładamy tylko jeden fragment, najwyżej do 25 s razem, i tylko gdy przerwa w mowie trwała do 2 s. Po błędzie zaczynamy od nowa.
4. Gdy Whisper pracuje na procesorze, rozpoznajemy same fragmenty, tak jak dotąd: słucha tam oknem ok. 10 s (ADR-0134) i dłuższy dźwięk uciąłby bez ostrzeżenia.

## Konsekwencje

### Pozytywne

- W pięciu miejscach mszy (ok. 2200 słów) błędów jest 117 zamiast 130, a zdań ze zmienionym sensem wyraźnie mniej. Pomiar: [raport](../benchmarks/live-mass-broadcast.md).
- Bez nowego modelu, bez dodatkowej pamięci karty i bez nowej zależności.

### Negatywne / koszty

- Rozpoznanie trwa średnio o ok. 0,1 s dłużej. Gdy granica jest niepewna, liczymy dwa razy (2 z 236 fragmentów).
- Pojedyncze słowa na granicy mogą się powtórzyć albo zginąć. Kilka zdań wychodzi gorzej niż dotąd.
- Rozpoznany wspólnie fragment częściej zaczyna się małą literą, więc tłumacz częściej uznaje go za dalszy ciąg zdania (ADR-0133).
- Komputer bez karty graficznej nic nie zyskuje.
- Poprzedniego, już wypowiedzianego tłumaczenia to nie poprawia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Poprzedni tekst jako podpowiedź (`prompt`) | „dignes” wyszło jako „de la force d'innière”: model dopisuje słowa, których nikt nie powiedział. |
| Dźwięk bez filtra szumu albo zmieszany z filtrowanym | Tyle samo błędów albo więcej. |
| Dokładniejsze szukanie (`beam_size` 5) | Tyle samo błędów, wolniej. |
| Pełny Whisper large-v3 (q5_0) | 128 błędów, 2–3 razy wolniejszy, ok. 0,5 GB więcej pamięci karty. |

## Powiązane

- [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md), issue #672
