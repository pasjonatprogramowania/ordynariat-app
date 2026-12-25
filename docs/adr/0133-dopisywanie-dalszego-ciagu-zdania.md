# ADR-0133: Lokalny tłumacz dopisuje dalszy ciąg przerwanego zdania

- **Status:** Zatwierdzony
- **Data:** 2026-12-25
- **Decydenci:** właściciel (zgoda na wdrożenie w trybie lokalnym), agent (sposób wdrożenia, zaakceptowany 2026-12-25)
- **Dotyczy:** `apps/broadcaster`, issue #672
- **Zmienia:** punkt [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md) „Model nie dostaje poprzednich zdań”

## Kontekst

Ksiądz robi pauzy w środku zdania, więc Whisper oddaje je w kawałkach. Tłumacz dostaje każdy kawałek osobno i gubi podmiot, przypadek i sens.
„Ceux qui vivent dans la rue” po „myśleć o” wychodzi jako „Ci, którzy…”, a „se donnera à nous” jako „Będzie się nam dostarczać”.

Podanie poprzednich zdań jako tła szkodzi: Hy-MT2 1,8B w 74 z 93 przypadków przetłumaczył samo tło.
Pomaga za to sposób z [pracy Koshkina i in.](https://arxiv.org/abs/2406.13476): model widzi całe zdanie, a początkiem jego odpowiedzi jest to, co już powiedzieliśmy. Wyniki: [raport z pomiarów](../benchmarks/live-mass-broadcast.md).

## Decyzja

1. Gdy wypowiedź dokańcza poprzednią, model dostaje obie razem oraz gotowe tłumaczenie pierwszej jako początek swojej odpowiedzi. Do głosu idzie tylko dopisana reszta.
2. Wypowiedź dokańcza poprzednią, gdy poprzednia nie skończyła się kropką, wielokropkiem, pytajnikiem ani wykrzyknikiem albo gdy nowa zaczyna się małą literą.
3. Cofamy się najwyżej o dwie wypowiedzi i nie dalej niż do początku zdania.
4. Zaczynamy od nowa po pauzie transmisji, po błędzie tłumaczenia i wtedy, gdy od poprzedniego tłumaczenia minęło ponad 15 s. Ten czas obejmuje też samą nową wypowiedź.
5. Gdy model nic nie dopisze albo dopisze tylko końcówkę słowa już wypowiedzianego, tłumaczymy samą wypowiedź, tak jak dotąd.

## Konsekwencje

### Pozytywne

- Dzielone zdania zachowują sens i odmianę.
- Prawie bez dodatkowego czasu, bez nowego modelu i bez nowej zależności.
- Można potem skrócić fragmenty, a z nimi opóźnienie.

### Negatywne / koszty

- Błąd w jednym fragmencie może przejść na następne, aż do końca zdania.
- Gdy głos jednego fragmentu zginie, słuchacz usłyszy dalszy ciąg bez początku.
- Źle usłyszanych słów to nie naprawia.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Czekanie na całe zdanie | Dokłada kilka sekund opóźnienia. |
| Poprzednie zdania jako tło | Model tłumaczy tło zamiast wypowiedzi. |
| Większy model (Hy-MT2 7B) | Razem z głosem i rozpoznawaniem zajmuje prawie całe 8 GB karty. |

## Powiązane

- [ADR-0121](0121-rownolegly-potok-tlumaczenia-nadawcy.md), issue #672
