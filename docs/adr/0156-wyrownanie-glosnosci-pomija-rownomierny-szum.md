# ADR-0156: Wyrównanie głośności pomija równomierny szum

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster/src/denoise.rs`, issue #956
- **Uzupełnia:** [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md), [ADR-0152](0152-rozwiazania-lokalne-w-trybie-online.md)

## Kontekst

Wyrównanie głośności uczyło się na każdej ramce głośniejszej niż stały próg. Szum kościoła jest głośniejszy od tego progu. Po ok. 20 s przerwy program wzmacniał sam szum, wykrywanie mowy podnosiło próg i na 23 prawdziwych nagraniach z dodanym sztucznym szumem ginęło ok. 26% mowy po przerwie.

## Decyzja

Program uczy się głośności tylko z ramki, która jest ponad 1,5 raza głośniejsza od tła, i tylko wtedy, gdy ostatnie 20 s dźwięku nie jest równomierne. Tło to 10. percentyl głośności wszystkich ramek z 20 s. Dźwięk jest równomierny, gdy 95. percentyl jest niższy niż pięć razy tło.

## Konsekwencje

### Pozytywne

- Na tych samych nagraniach po przerwie 20–60 s ginie 0,2–0,4% mowy zamiast ok. 26%.
- Cichy mikrofon (mowa 0,003–0,01) nadal jest podgłaśniany.

### Negatywne / koszty

- Po długim, głośnym dźwięku bez pauz cichy mikrofon wraca do pełnej głośności później: w teście z tonem ok. 32 s zamiast 21 s.
- Bardzo cicha mowa, bliska poziomowi szumu, może wyglądać na równomierny dźwięk i pozostać za cicha.

### Neutralne

- Nie sprawdzono prawdziwej ciszy w kościele z mikrofonu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko ramki 3 razy głośniejsze od tła | Przy cichym mikrofonie ginie 13–18% mowy zamiast 6–8%. |
| Tylko ramki 1,5 raza głośniejsze od tła | Przy cichym mikrofonie ginie 8–9% mowy. |
| Wyższy stały próg | Cichy mikrofon nie byłby podgłaśniany. |
