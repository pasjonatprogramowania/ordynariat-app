# ADR-0149: Modlitwa trwa mimo przesłyszeń

- **Status:** Proponowany
- **Data:** 2026-12-27
- **Decydenci:** właściciel (zlecenie po próbie, lista modlitw), agent (sposób dopasowania)
- **Dotyczy:** `apps/broadcaster/src/fixed_texts.rs`, `apps/broadcaster/data/*.tsv`, issue #672
- **Rozszerza:** [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) (punkty 2 i 3), [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md)

## Kontekst

W próbie właściciela 2026-12-27 Skład Apostolski padł w 12 fragmentach. Whisper usłyszał dobrze 97 ze 112 słów, ale oficjalny tekst dostały tylko 4 fragmenty. Resztę przetłumaczył model, np. „Je croise l'Esprit Saint” jako „Spotykam Ducha Świętego”.

Powód: ADR-0137 wymaga, żeby każde usłyszane słowo było podobne do słowa modlitwy. Jedno obce słowo („Celle” zamiast „créateur du ciel”) odrzucało cały fragment, a program zapominał, że trwa modlitwa. Następne fragmenty musiały wtedy pasować jak początek nowej modlitwy.

## Decyzja

1. Gdy trwa długa modlitwa (ponad 6 wierszy) i fragment nie pasuje według ADR-0137, porównujemy go z dalszym ciągiem tej modlitwy. Tekst oficjalny pada, gdy:
   - co najmniej 3/4 usłyszanych słów stoi w modlitwie w tej samej kolejności,
   - dalszy ciąg zaczyna się najwyżej 8 słów za miejscem, w którym skończył się poprzedni fragment (przy fragmencie krótszym niż 6 słów: najwyżej 1),
   - liczba przeczeń się zgadza.
2. Fragment do 4 słów, który zaczyna się dokładnie od dalszego ciągu niedokończonego wiersza, wystarczy, że pasuje w połowie („le Père de Lucie” po „est assis à la droite de Dieu”).
3. Jeden niepasujący fragment nie kończy długiej modlitwy: tłumaczy go model, a następny fragment może ją podjąć, jeśli ma co najmniej 6 słów i spełnia punkt 1. Wolno wtedy przeskoczyć 24 słowa. Drugi z rzędu kończy modlitwę.
4. Początek modlitwy, dialogi i słowa ustanowienia rozpoznajemy bez zmian (ADR-0137, ADR-0141).
5. Do tabel dochodzą: Skład Apostolski po włosku i łacinie oraz „Pod Twoją obronę”, „Anioł Pański” (wezwania), „Wieczny odpoczynek” i „Duszo Chrystusowa” we wszystkich trzech językach.
6. Zakończenie „Par le Christ, notre Seigneur” trafia do tabel, a zwroty tłumaczone źle w próbie („envoie ton esprit”, „non voyant”) do słowniczka (ADR-0130).
7. Nie dodajemy tekstów, które ADR-0137 wyklucza (embolizm, modlitwy eucharystyczne, prefacje), bo repozytorium jest publiczne.

## Konsekwencje

### Pozytywne

- Wierni słyszą całe „Wierzę w Boga” w znanym brzmieniu mimo pojedynczych przesłyszeń.

### Negatywne / koszty

- Słowa dodane przez kapłana w środku długiej modlitwy przepadną, jeśli stanowią najwyżej ćwierć fragmentu.

### Neutralne

- Modlitwa, której początku program nie rozpozna, nadal trafia do modelu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pełne modlitwy w poleceniu dla modelu | Małe modele gubią się w długich listach (ADR-0130), a brzmienie nadal nie byłoby pewne. |
| Większy tłumacz (ADR-0142) | Na tych samych fragmentach też nie oddaje oficjalnego tekstu, bo błąd powstaje przy słuchaniu. |
| Łagodniejszy próg także dla początku modlitwy | Zdania kazania zaczynałyby modlitwę. |

## Powiązane

- [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md), [ADR-0141](0141-slowa-ustanowienia-zawsze-oficjalne.md), issue #672
