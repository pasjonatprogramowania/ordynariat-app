# ADR-0153: Pełne teksty stałe mszy i modlitw w tabelach nadawcy

- **Status:** Proponowany
- **Data:** 2026-12-28
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** `apps/broadcaster/data/mass-fr-pl.tsv`, `apps/broadcaster/data/mass-it-pl.tsv`, `apps/broadcaster/data/mass-la-pl.tsv`, `apps/broadcaster/data/glossary-fr-pl.tsv`, `apps/broadcaster/src/fixed_texts.rs`, #953
- **Zmienia:** pkt 6 [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md)

## Kontekst

Punkt 6 zatwierdzonego [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) ograniczał pliki `apps/broadcaster/data/mass-{fr,it,la}-pl.tsv` wyłącznie do dialogów, modlitw wiernych i słów ustanowienia z obawy o prawa autorskie do dłuższych modlitw kapłana z Mszału Rzymskiego.

W praktyce podczas transmisji mszy modele tłumaczące (szczególnie lokalne i słabsze modele chmurowe) błędnie tłumaczą albo przekręcają stałe modlitwy odmawiane przez kapłana: ofiarowanie chleba i wina, początek prefacji, epiklezę, anamnezę, embolizm i modlitwę o pokój. W #953 właściciel repozytorium dostarczył kompletne wzorcowe zestawienie części stałych i modlitw w czterech językach (PL, FR, IT, LA) i podjął decyzję, aby w pełni z nich korzystać.

## Decyzja

Decyzją właściciela z 2026-12-28 znosimy ograniczenie z pkt 6 ADR-0137:

1. Stałe teksty mszy i modlitwy (w tym modlitwy kapłana: ofiarowanie chleba i wina, początek prefacji zwykłej, epikleza z II Modlitwy Eucharystycznej, anamneza, embolizm, modlitwa o pokój oraz wybrane modlitwy dodatkowe) traktujemy jako zwolnione z ograniczeń praw autorskich i przechowujemy w tabelach `apps/broadcaster/data/mass-fr-pl.tsv`, `apps/broadcaster/data/mass-it-pl.tsv` oraz `apps/broadcaster/data/mass-la-pl.tsv`.
2. Uzupełniamy słowniczek `apps/broadcaster/data/glossary-fr-pl.tsv` o jednoznaczne, krótkie zwroty liturgiczne pochodzące z dodanych modlitw.
3. Teksty zmienne dnia (kolekta, modlitwa nad darami, modlitwa po Komunii) oraz kazania pozostają poza tabelami i nadal tłumaczy je model.
4. Zatwierdzonego ADR-0137 nie edytujemy wstecznie (zgodnie z `AGENTS.md` § 10.1); niniejszy dokument zastępuje jego pkt 6.

## Konsekwencje

### Pozytywne
- Wierni słyszą wierne, oficjalne polskie brzmienie także dłuższych stałych modlitw kapłana w trzech językach źródłowych (FR, IT, LA), bez opóźnienia i bez błędów modelu.
- Teksty z tabel służą jednocześnie jako jednoznaczne źródło odniesienia dla testów i ewaluacji modeli.

### Negatywne / koszty
- Dłuższe tabele zwiększają nieco liczbę linii do przeszukania w `fixed_texts.rs` (nadal pomijalny koszt w pamięci, < 1 ms).
- Identyczne początki modlitw (np. pierwsza linia ofiarowania chleba i wina) dają remis przy samym początku i rozstrzygają się dopiero po kolejnym słowie (`pain`/`vin`, `pane`/`vino`, `panem`/`vinum`).
- Właściciel repozytorium przyjmuje odpowiedzialność za umieszczenie pełnych tekstów modlitw w publicznym repozytorium.

### Neutralne
- Pozostałe zasady dopasowania z ADR-0137 (próg różnic, liczba przeczeń, odrzucenie remisów, łączenie z niepasującym tekstem) oraz ADR-0149 pozostają bez zmian.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawienie pkt 6 ADR-0137 i wyłącznie dialogów | Modlitwy kapłana nadal zależałyby od kaprysów modelu tłumaczącego |
| Wyłącznie pojedyncze zwroty w `glossary-fr-pl.tsv` | Nie gwarantuje oficjalnego brzmienia całych modlitw (ADR-0137) |

## Powiązane

- Issues: #953, #899, #889, #672
- ADR-y: `docs/adr/0137-oficjalne-teksty-stalych-czesci-mszy.md`, `docs/adr/0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md`, `docs/adr/0149-modlitwa-mimo-przeslyszen.md`
