# ADR-0145: Język każdego zdania i cichy mikrofon w trybie lokalnym

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie po próbie na żywo), agent (metoda i pomiar)
- **Dotyczy:** `apps/broadcaster` (`local_adapters.rs`, `denoise.rs`, `fixed_texts.rs`, `transcript_filter.rs`), issue #897
- **Rozszerza:** [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md)

## Kontekst

Pierwsza próba na żywo z mikrofonem laptopa zgubiła prawie całą mszę. Przyczyny były dwie:

1. **Język na sztywno.** Na mszy padał włoski, łacina i francuski, a Whisper dostawał zawsze francuski. Dla innego języka oddaje wtedy „...” i zdanie znika.
2. **Cichy mikrofon.** Próg wykrywania mowy jest stały, a tryb lokalny nie wyrównywał głośności.

## Decyzja

1. **Whisper sam rozpoznaje język każdego fragmentu.** Wybrany język mszy jest głównym: inny wygrywa dopiero, gdy jest dwa razy pewniejszy. Dozwolone są: francuski, włoski, łacina, hiszpański, portugalski, niemiecki, angielski i polski. Program najpierw pyta o sam język, potem o tekst w tym języku. Fragment łączy się z poprzednim (ADR-0136) tylko wtedy, gdy oba są w tym samym języku: inaczej Whisper zapisywał włoskie słowa konsekracji po francusku.
2. **Tłumacz nie dostaje nazwy języka.** Hy-MT sam go rozpoznaje, więc nic się nie zmienia w poleceniu.
3. **Teksty stałe mszy są też po włosku i łacinie.** Szukamy we wszystkich trzech językach naraz, bo Whisper podpisuje łacinę jako włoski, hiszpański albo angielski. Obie listy są krótsze niż francuska: nie ma w nich m.in. Składu Apostolskiego i modlitwy powszechnej. Po łacińskiej Ewangelii „Verbum Domini” brzmi „Oto słowo Boże”, bo łacina ma jedno zdanie na oba miejsca.
4. **Wyrównanie głośności przed filtrem szumu.** Tylko wzmacnia (najwyżej 30 razy), do poziomu mowy 0,05. Głośność mowy bierze z ostatnich 20 s dźwięku. Po huku cichy mikrofon wraca w ok. 5 s, a po długim śpiewie w ok. 18 s. Głośnego nagrania nie zmienia. Po 20 s głośnej mowy dotyczy to też pauzy do ok. 15 s.
5. **Opis dźwięku w nawiasie** („(singing in foreign language)”) i „choir sings” nie są mową i nie idą do lektora.
6. **Modele Vulkan (tłumacz i lektor) leżą w całości w pamięci karty.** Silniki startują ze zmienną `GGML_VK_DISABLE_HOST_VISIBLE_VIDMEM=1`. Bez niej silnik prosi o pamięć widoczną dla procesora, a Windows potrafi trzymać jej część w RAM-ie mimo wolnego miejsca na karcie.
7. **Głos ma limit 40 s na wypowiedź** (`--max-frames 1000`). Bez limitu silnik głosu przy długim zdaniu dobierał pamięć karty i rozpoznawanie mowy kończyło się błędem „out of memory”. Zapas przy dużym tłumaczu rośnie ze 100 do 400 MB, a próg 7200 MB wolnej pamięci z ADR-0142 pkt 4 zostaje, bo głos zajmuje o 300 MB mniej.
8. **Na Windows rozpoznawanie na karcie ma 10 s na odpowiedź** zamiast 30 s. Na Macu zostaje 30 s, bo pierwsze zdanie trwało tam w testach do 23 s. Obok dużego tłumacza rozpoznawanie wraca po awarii na kartę, gdy jest na niej 1400 MB (dotąd 2000 MB, czyli nigdy).
9. Bez nowych ustawień w aplikacji.

## Pomiar

**Cichy mikrofon.** 5 minut francuskiej mszy z pogłosem pokoju, pasmem głośnika i szumem. Odnalezione słowa odniesienia:

| Głośność (RMS)      | Przed | Po  |
| ------------------- | ----- | --- |
| Nagranie z miksera  | 86%   | 86% |
| Mikrofon 0,015      | 67%   | 80% |
| Mikrofon 0,008      | 13%   | 80% |
| Mikrofon 0,004      | 0%    | 77% |

**Język.** Na dwóch francuskich fragmentach mszy język zmienił się w 1 z 92 odcinków (samo „Oui.”), jeszcze bez podwójnej wagi języka głównego. Na nagraniu mszy włosko-francuskiej program słyszy znak krzyża, akt pokuty i modlitwę eucharystyczną; śpiewane zakończenie doksologii zapisał źle. Przez 3 minuty śpiewu chóru nie wypowiedział żadnego fałszywego zdania.

**Tłumaczenie.** 24 zdania włoskie i 16 łacińskich, ułożone i ocenione na ślepo przez model Gemini (skala 1–5):

| Model tłumacza              | Włoski | Łacina |
| --------------------------- | ------ | ------ |
| Hy-MT3-7B IQ2 (na karcie)   | 4,1    | 4,1    |
| Hy-MT2-1.8B Q8 (zapasowy)   | 3,2    | 1,9    |

**Czas.** Rozpoznanie języka kosztuje ok. 0,2 s na karcie i ok. 0,5 s na procesorze. Ze znanym językiem samo rozpoznanie jest szybsze, więc na karcie łączny czas się nie zmienia (ok. 0,4 s na zdanie).

**Szybkość tłumacza.** RTX 3070 Ti Laptop (8 GB), `llama-bench`, dwa przebiegi na zmianę:

| Model         | Bez zmiennej  | Ze zmienną     |
| ------------- | ------------- | -------------- |
| Hy-MT3-7B IQ2 | 9,5 tokenu/s  | 58 tokenów/s   |

Ten sam model kilka godzin wcześniej pisał bez zmiennej 46–58 tokenów/s, więc spowolnienie zależy od stanu pamięci karty. Lektor ze zmienną i bez niej mówi tak samo szybko.

**Pamięć karty** podczas pracy, w MB: rozpoznawanie 967, duży tłumacz 3930, głos przy zdaniu 241 znaków 2030 bez limitu i 1720 z limitem. Razem 6930 przed zmianą i 6620 po zmianie.

W próbie w oknie programu, przed zmianą z pkt 7 i 8, brak pamięci karty zatrzymał rozpoznawanie na 54 s. Potem działało na procesorze, a tłumaczenie wychodziło z opóźnieniem 40–57 s aż do dłuższej ciszy.

Po zmianie ta sama msza od tego samego miejsca, 9,5 minuty: 37 zdań nadanych, żadne nie zgubione. Od końca zdania do dźwięku mediana 2,0 s, najdłużej 3,4 s. Wolnej pamięci karty było najmniej 698 MB.

## Konsekwencje

### Pozytywne

- Msza w kilku językach działa bez ustawiania czegokolwiek.
- Mikrofon laptopa ustawiony dalej od głośnika jest używalny.

### Negatywne / koszty

- Łacinę poza tekstami stałymi dobrze tłumaczy tylko duży model. Mały, używany przy braku miejsca na karcie, myli jej sens.
- Śpiewany włoski bywa zapisany jako hiszpański. Tłumaczenie wychodzi mimo to dobre.
- Na cichym mikrofonie wzmacniany jest też szum. Usuwa go filtr, ale w głośnym otoczeniu nadal pomaga tylko mikrofon bliżej kapłana.
- Mówionej łaciny na nagraniu prawie nie ma, więc sprawdzone jest tylko tłumaczenie jej tekstu, nie rozpoznawanie.
- Mikrofon był symulowany. Prawdziwy trzeba sprawdzić w kolejnej próbie.
- Zdania do oceny tłumaczenia ułożył i ocenił ten sam model, więc liczby służą do porównania modeli, a nie jako miara bezwzględna.

## Rozważone alternatywy

| Alternatywa                                    | Dlaczego odrzucona                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Przełącznik języka w trakcie mszy              | Organizator nie zdąży: język zmienia się między zdaniami.                                               |
| Whisper w pełni automatyczny, bez języka mszy  | Krótkie „Oui.” i szum stają się angielskim albo innym przypadkowym językiem.                            |
| Przekazywanie wykrytego języka tłumaczowi      | Niepotrzebne: polecenie Hy-MT nie zawiera języka źródłowego, a słowniczek dopasowuje się po słowach.    |
| Niższy próg wykrywania mowy                    | Na głośnym nagraniu szum i pogłos zasłaniałyby koniec zdania.                                           |
| Istniejący `RmsNormalizer`                     | Celowo nie wzmacnia dźwięku poniżej progu mowy, a to jest właśnie ten przypadek.                        |
