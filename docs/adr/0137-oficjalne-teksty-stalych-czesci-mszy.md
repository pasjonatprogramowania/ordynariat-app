# ADR-0137: Oficjalne polskie teksty stałych części mszy

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie), agent (sposób wdrożenia)
- **Dotyczy:** `apps/broadcaster`, tryb lokalny, issue #672
- **Rozszerza:** [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md)

## Kontekst

Dialogi i modlitwy mszy mają w Polsce jedno zatwierdzone brzmienie, które wierni znają na pamięć. Model tłumaczy je za każdym razem od nowa i po swojemu. Słowniczek z ADR-0130 poprawia pojedyncze zwroty, a nie całe modlitwy.

## Decyzja

1. Plik `apps/broadcaster/data/mass-fr-pl.tsv` trzyma stałe części mszy wiersz po wierszu: francuski i polski.
2. Każdy rozpoznany fragment porównujemy z tabelą, zanim trafi do modelu. Whisper czasem słyszy źle, więc na 8 słów wolno jedno inne (jedno pominięte zawsze), a w dalszym ciągu tej samej modlitwy 30%.
3. Tekst oficjalny pada tylko wtedy, gdy to na pewno modlitwa. W razie wątpliwości tłumaczy model:
   - fragment krótszy niż 6 słów musi być co do słowa całym wierszem albo dalszym ciągiem modlitwy sprzed najwyżej 15 s;
   - liczba przeczeń musi się zgadzać („Pan **nie** jest z wami” to kazanie);
   - na początku i na końcu może być najwyżej jedno obce słowo;
   - dwie różne modlitwy pasujące tak samo dobrze to za mało, np. przy źle usłyszanym imieniu ewangelisty.
4. Mówimy wiersze, które fragment obejmuje w ponad jednej trzeciej. Wiersz przecięty na dwa fragmenty pada raz.
5. Czego nie ma w tabeli, tłumaczy model, tak jak dotąd. Po stałej części model zaczyna od nowego zdania (ADR-0133).
6. W tabeli są tylko dialogi, modlitwy wiernych i słowa ustanowienia. Kolekt, prefacji i pozostałych słów modlitw eucharystycznych nie kopiujemy: przekłady są chronione prawem autorskim, a repozytorium jest publiczne.

Polskie wiersze sprawdzono 2026-12-26 z tekstem [Obrzędów Mszy świętej](https://opoka.org.pl/biblioteka/M/ME/op_obrzedy), a francuskie modlitwy wiernych ze stronami [diecezji paryskiej](https://dioceseparis.fr/nouvelle-traduction-francaise-du.html) (mszał z 2021 r.).

## Konsekwencje

### Pozytywne

- Wierni słyszą znane słowa, a nie ich wariant. Fragment z tabeli nie czeka na model.
- Bez nowego modelu i nowej zależności. Poprawka tekstu to zmiana jednego wiersza w pliku.

### Negatywne / koszty

- Tylko para francuski → polski.
- Śpiewane części Whisper często słyszy zbyt źle, żeby je dopasować.
- Wierny cytat modlitwy w kazaniu też dostanie tekst oficjalny.
- Gdy fragment łączy modlitwę z czymś innym, całość tłumaczy model, więc modlitwa brzmi wtedy po staremu.
- Pojedyncze słowo dodane na brzegu modlitwy może zginąć.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Modlitwy w słowniczku podawanym modelowi | Małe modele gubią się w długich listach (ADR-0130) i nie gwarantują brzmienia. |
| Porównanie znaczenia osobnym modelem | Dodatkowa pamięć i czas; różnice to pojedyncze słowa, wystarczy porównanie słów. |
| Pełny tekst mszału | Prawo autorskie i publiczne repozytorium. |

## Powiązane

- [ADR-0133](0133-dopisywanie-dalszego-ciagu-zdania.md), [ADR-0136](0136-rozpoznawanie-z-poprzednim-fragmentem.md), issue #672
