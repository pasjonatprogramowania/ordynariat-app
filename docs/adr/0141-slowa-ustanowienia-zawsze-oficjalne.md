# ADR-0141: Słowa ustanowienia zawsze oficjalnym tekstem

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie #884), agent (reguła)
- **Dotyczy:** `apps/broadcaster/src/fixed_texts.rs`
- **Zmienia:** [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) pkt 2 i 3, tylko dla słów ustanowienia

## Kontekst

W próbie generalnej z 2026-12-26, przy lekkim szumie tłumu, Whisper usłyszał nad chlebem „libre et paix” zamiast „livré pour vous”. Trzy różne słowa to więcej, niż dopuszcza ADR-0137, więc zdanie poszło do modelu. Słuchacz usłyszał: „To jest to jest bowiem Ciało moje, wolne i pokój”. Nad kielichem jedno dodatkowe słowo („Prennez-les”) też oddało zdanie modelowi.

To najważniejsze słowa mszy, a kapłan nie dodaje do nich nic od siebie.

## Decyzja

Przyjmujemy, że po rozpoznaniu rdzenia słów ustanowienia program mówi cały oficjalny tekst, nawet gdy reszta jest źle usłyszana.

1. Rdzeń to „ceci est mon corps” albo „ceci est la coupe de mon sang”, co do słowa.
2. Reguła działa tylko, gdy tuż przed rdzeniem padło wezwanie („mangez…” albo „buvez…”), w tym samym fragmencie albo w poprzednim, rozpoznanym jako ta modlitwa.
3. Źle usłyszane mogą być słowa wezwania oraz najwyżej 4 słowa po „ceci est mon corps”. Dłuższy ciąg dalszy albo przeczenie to już kazanie i tłumaczy je model.
4. Najpierw działają zwykłe zasady ADR-0137. Ta reguła jest zapasowa.
5. „Ceci est mon corps” znika ze słowniczka modelu. Z tą pozycją model powtarzał początek („to jest to jest bowiem Ciało moje”), a bez niej mówi w kazaniu zwyczajnie „to jest moje ciało”.

Zdań narracji przed konsekracją (wzięcie chleba i kielicha) nie dodajemy: należą do modlitwy eucharystycznej, której ADR-0137 pkt 6 nie kopiuje z powodu praw autorskich.

## Konsekwencje

### Pozytywne

- Wierni słyszą właściwe słowa także przy szumie.

### Negatywne / koszty

- Skrócony cytat w kazaniu („Prenez et mangez, ceci est mon corps, dit Jésus”) też dostanie cały oficjalny tekst, bez „mówi Jezus”.
- Gdy Whisper źle usłyszy sam rdzeń albo połączy słowa ustanowienia z narracją w jeden fragment, dalej tłumaczy model.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Większa liczba różnic dla wszystkich modlitw | Kazanie zaczęłoby dostawać teksty modlitw. |
| Reguła bez wezwania, po samym „ceci est mon corps” | Te słowa często padają w kazaniu. |

## Powiązane

- issue #884, [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md)
