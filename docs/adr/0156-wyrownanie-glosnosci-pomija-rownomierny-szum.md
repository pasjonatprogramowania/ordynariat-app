# ADR-0156: Wyrównanie głośności pomija równomierny szum

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** agent, do akceptacji w PR
- **Dotyczy:** `apps/broadcaster/src/denoise.rs`, issue #956
- **Uzupełnia:** [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md), [ADR-0152](0152-rozwiazania-lokalne-w-trybie-online.md)

## Kontekst

Wyrównanie głośności uczyło się na każdej ramce głośniejszej niż stały próg. Szum kościoła jest głośniejszy od tego progu. Po ok. 20 s przerwy program wzmacniał sam szum, wykrywanie mowy podnosiło próg i na 23 prawdziwych nagraniach z dodanym sztucznym szumem ginęło ok. 26% mowy po przerwie.

## Decyzja

Program uczy się głośności tylko z ramki, która jest ponad 1,5 raza głośniejsza od tła, i tylko wtedy, gdy ostatnie 20 s dźwięku nie jest równomierne. Tło to 10. percentyl głośności wszystkich ramek z 20 s. Dźwięk jest równomierny, gdy 95. percentyl jest niższy niż dwa razy tło.

Próg wybraliśmy na 4 fragmentach prawdziwej mszy po 45 s, z dodanym sztucznym szumem i przerwą 40 s. Tabela podaje, jaka część mowy ginie przed przerwą i po niej:

| Mowa / szum | bez zmiany | próg 5 | próg 3 | **próg 2** |
| --- | --- | --- | --- | --- |
| 0,05 / 0,002 | 2% / 60% | 2% / 2% | 2% / 2% | **2% / 2%** |
| 0,01 / 0,0015 | 5% / 76% | 11% / 14% | 17% / 14% | **17% / 14%** |
| 0,005 / 0,0006 | 7% / 5% | 7% / 5% | 7% / 5% | **7% / 5%** |
| 0,01 / 0,003 | 0% / 0%, przerwa uznana za mowę | 94% / 90% | 40% / 51% | **30% / 40%** |
| 0,02 / 0,006 | 0% / 0%, przerwa uznana za mowę | 59% / 58% | 39% / 51% | **39% / 51%** |

Progi 1,5–2 dają prawie takie same wyniki.

## Konsekwencje

### Pozytywne

- Na tych samych nagraniach po przerwie 20–60 s ginie 0,2–0,4% mowy zamiast ok. 26%.
- Cichy mikrofon (mowa 0,003–0,01) nadal jest podgłaśniany.

### Negatywne / koszty

- Po długim, głośnym dźwięku bez pauz cichy mikrofon wraca do pełnej głośności później: w teście z tonem ok. 32 s zamiast 21 s.
- Gdy mowa jest tylko ok. 10 dB głośniejsza od szumu, ginie jej 30–50%. Bez tej zmiany nie ginęła, ale program wysyłał do rozpoznawania także sam szum z całej przerwy.

### Neutralne

- Nie sprawdzono prawdziwej ciszy w kościele z mikrofonu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko ramki 3 razy głośniejsze od tła | Przy cichym mikrofonie ginie 13–18% mowy zamiast 6–8%. |
| Tylko ramki 1,5 raza głośniejsze od tła | Przy cichym mikrofonie ginie 8–9% mowy. |
| Limit wzmocnienia, żeby szum nie przekroczył progu mowy | Przy cichym mikrofonie ginie 20–33% mowy zamiast 5–17%. |
| Wyższy stały próg | Cichy mikrofon nie byłby podgłaśniany. |
