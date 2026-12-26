# ADR-0141: Słowa ustanowienia zawsze oficjalnym tekstem

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie #884), agent (reguła)
- **Dotyczy:** `apps/broadcaster/src/fixed_texts.rs`
- **Zmienia:** [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) pkt 2 i 3, tylko dla słów ustanowienia

## Kontekst

W próbie generalnej z 2026-12-26, przy lekkim szumie tłumu, Whisper usłyszał nad chlebem „libre et paix” zamiast „livré pour vous”. Trzy różne słowa to więcej, niż dopuszcza ADR-0137, więc zdanie poszło do modelu. Słuchacz usłyszał: „To jest to jest bowiem Ciało moje, wolne i pokój”. Nad kielichem jedno dodatkowe słowo („Prennez-les”) też oddało zdanie modelowi.

To najważniejsze słowa mszy, a kapłan nie dodaje do nich nic od siebie.

## Decyzja

Przyjmujemy, że po rozpoznaniu rdzenia słów ustanowienia program mówi oficjalny tekst, nawet gdy słowa obok rdzenia są źle usłyszane.

1. Rdzeń to „ceci est mon corps” albo „ceci est la coupe de mon sang”, co do słowa.
2. Reguła działa tylko, gdy tuż przed rdzeniem padło wezwanie („mangez…” albo „buvez…”), w tym samym fragmencie albo w poprzednim. Samo wezwanie zakończone „mangez-en tous” albo „buvez-en tous” też dostaje oficjalny tekst. W wezwaniu wolno mieć źle usłyszane słowa, ale nie przeczenie. Gdy wezwanie było w poprzednim fragmencie, przed rdzeniem może stać jedno słowo (zwykle „car”).
3. Słowa po rdzeniu zamieniamy na oficjalne, gdy nie ma wśród nich przeczenia i:
   - nad chlebem jest ich najwyżej 4 (zostaje tylko „livré pour vous”); w osobnym fragmencie obowiązuje też zasada niżej;
   - nad kielichem co najmniej połowa brzmi podobnie do kolejnych słów modlitwy.

   Gdy te słowa są w osobnym fragmencie, pierwsze musi przypominać początek końca modlitwy, a z dłuższych słów (ponad 3 litery) co najmniej połowa musi pasować. Inaczej zniknęłoby zwykłe zdanie powiedziane po konsekracji.

   W innym wypadku cały fragment ocenia ADR-0137, czyli zwykle tłumaczy go model.
4. Najpierw działają zwykłe zasady ADR-0137. Ta reguła jest zapasowa.
5. „Ceci est mon corps” znika ze słowniczka modelu. Z tą pozycją model powtarzał początek („to jest to jest bowiem Ciało moje”), a bez niej mówi w kazaniu zwyczajnie „to jest moje ciało”.

Zdań narracji przed konsekracją (wzięcie chleba i kielicha) nie dodajemy: należą do modlitwy eucharystycznej, której ADR-0137 pkt 6 nie kopiuje z powodu praw autorskich.

## Konsekwencje

### Pozytywne

- Wierni słyszą właściwe słowa także przy szumie.

### Negatywne / koszty

- Skrócony cytat w kazaniu („Prenez et mangez, ceci est mon corps, dit Jésus”) też dostanie cały oficjalny tekst, bez „mówi Jezus”. Tak samo zniknie bardzo krótkie zdanie (do 4 słów), które Whisper dołączy do słów nad chlebem w jednym fragmencie, albo osobne zdanie, które brzmi prawie jak „livré pour vous” („Livrez-vous à Dieu”). Nad kielichem też może zniknąć krótkie zdanie sklejone z rdzeniem („Les fidèles se lèvent”).
- Model dalej tłumaczy, gdy Whisper źle usłyszy sam rdzeń, gdy cięcie wypadnie w środku rdzenia albo gdy słowa ustanowienia połączą się z narracją w jeden fragment.
- Gdy cięcie wypadnie w środku źle usłyszanego końca („libre” | „et paix”), po oficjalnym tekście padnie jeszcze tłumaczenie resztki.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Większa liczba różnic dla wszystkich modlitw | Kazanie zaczęłoby dostawać teksty modlitw. |
| Reguła bez wezwania, po samym „ceci est mon corps” | Te słowa często padają w kazaniu. |

## Powiązane

- issue #884, [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md)
