# ADR-0154: Kandydaci do rozbudowy – lżejsze modele i zasoby religijne

- **Status:** Proponowany
- **Data:** 2026-12-29
- **Decydenci:** propozycja agenta na podstawie zgłoszenia #968; właściciel jeszcze nie zatwierdził
- **Dotyczy:** `apps/broadcaster`, `infra/models`, #968, #889, #899
- **Uzupełnia:** [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md), [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md), [ADR-0142](0142-wiekszy-tlumacz-na-karcie.md)

## Kontekst

Słaby komputer (bez karty graficznej albo z małą kartą) liczy lokalne tłumaczenie mszy na procesorze ([ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)). Mniej pamięci i szybsze modele dają większy zapas. Szukaliśmy też gotowego modelu i danych do tłumaczenia liturgii.

Skąd są liczby:

- **Autorzy** – karty modeli i zbiorów na Hugging Face z 2026-12-28. To deklaracje autorów, nie nasze pomiary. Tych modeli i zbiorów nie pobraliśmy i nie uruchomiliśmy.
- **Nasz pomiar** – tak oznaczone liczby zmierzyliśmy sami (zgłoszenie #968 lub wskazany ADR).

„Nie podano” znaczy, że zgłoszenie i ADR-y nie podają tej wartości. „Nie zmierzono” znaczy, że nie mamy własnego pomiaru.

Wnioski z przeglądu:

1. Rozpoznawanie mowy: Parakeet Ultra to najmocniejszy kandydat.
2. Tłumacz: Hy-MT3 1,8B albo Hy-MT2 1,8B w Q4_K_M są mniejsze od dzisiejszego Q8.
3. Nie znaleźliśmy gotowego modelu do tłumaczenia liturgii z francuskiego na polski. Są zbiory tekstów, które mogą pomóc w #889.

## Decyzja

Przyjmujemy poniższą listę kandydatów, warunek przyjęcia i kolejność prób. Ten ADR nie zmienia kodu ani modeli w aplikacji. **Pobranie każdego modelu i zbioru wymaga zgody właściciela.**

### Warunek przyjęcia modelu

Model trafia do aplikacji tylko, gdy spełni oba warunki:

1. przejdzie test na ślepo na zdaniach z mszy według [ADR-0142](0142-wiekszy-tlumacz-na-karcie.md) i nie będzie gorszy od modelu, który zastępuje,
2. na 4 rdzeniach procesora pracuje szybciej niż mowa.

Zasada z ADR-0142 zostaje: wybieramy największy model, który mieści się na urządzeniu i nadąża za mszą. Kandydaci z tego ADR są dla komputerów, na których dzisiejszy model się nie mieści albo nie nadąża, lub w których test na ślepo nie pokaże straty po kwantyzacji.

### A. Rozpoznawanie mowy

Błędy (FLEURS, francuski) i szybkość: autorzy, wersje Q8 w silniku transcribe.cpp, Ryzen 4750U (procesor / zintegrowana grafika). „13×” to 13 s mowy w 1 s.

| Model | Błędy | Szybkość |
| --- | --- | --- |
| Whisper small (dziś na procesorze) | 13,3% | 5,9× / 11,7× |
| Whisper large-v3-turbo (dziś na karcie) | 5,5% | 1,4× / 3,1× |
| Parakeet TDT 0.6B v3 | 5,3% | 13,7× / 25× |
| Parakeet Ultra | 4,7% | 13,3× / 23× |
| Whisper small Q8 | 13,3% | 5,9× / 11,7× |

| Kandydat | Co zastępuje | Rozmiar | RAM | Licencja | Silnik | Ryzyko | Decyzja |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Whisper small Q8](https://huggingface.co/handy-computer/whisper-small-gguf) | Whisper small na procesorze (488 MB) | 270 MB | **nasz pomiar:** 403 MB zamiast 616 MB | Apache-2.0 | dzisiejszy `whisper-server`; plik robimy naszym `whisper-quantize` | ten sam tekst tylko w 5 z 6 fragmentów mszy (**nasz pomiar**) | **Testować** |
| [Parakeet Ultra](https://huggingface.co/handy-computer/parakeet-ultra-gguf) | Whisper small na procesorze | Q4 486 MB, Q8 740 MB | nie zmierzono | CC-BY-4.0 | [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) 0.6.0 | brak łaciny, drugi silnik | **Testować** |
| [Parakeet TDT 0.6B v3](https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf) | to samo | Q4 485 MB, Q8 740 MB | nie zmierzono | CC-BY-4.0 | transcribe.cpp | jak wyżej; więcej błędów niż Ultra przy tym samym rozmiarze | **Odrzucić** (wybieramy Ultra) |

Czas Whisper small Q8 (**nasz pomiar**): 1,24 s zamiast 1,48 s na 7 s mowy, 4 rdzenie.

Do sprawdzenia przy Parakeet:

- transcribe.cpp (MIT, wydanie z 2026-12-07) ma według autorów paczki dla Windows, Linux i macOS oraz interfejs dla Rust. Wspólnego serwera HTTP jak w whisper.cpp opis nie wymienia.
- Jak silnik podaje wykryty język i jego pewność. Program tego używa ([ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md), `spoken_language`).
- FLEURS to czyste, czytane zdania. Pogłos kościoła trzeba zmierzyć osobno.
- CC-BY-4.0 wymaga podania autorów w aplikacji.

### Łacina, jeśli wejdzie Parakeet

Parakeet zna francuski, włoski, polski, hiszpański, portugalski, niemiecki i angielski. Nie zna łaciny, a [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md) jej wymaga.

Parakeet nie wchodzi, dopóki łacina nie działa. Rozwiązania do sprawdzenia, w tej kolejności:

1. łacinę dalej rozpoznaje Whisper,
2. stałe łacińskie modlitwy dopasowujemy do list tekstów ([ADR-0149](0149-modlitwa-mimo-przeslyszen.md), [ADR-0153](0153-pelne-teksty-mszy-i-modlitw-w-tabelach.md)).

Otwarte pytania: skąd program ma wiedzieć, że słyszy łacinę, skoro Parakeet jej nie zna; ile RAM zajmą dwa silniki rozpoznawania; czy z zapisu łaciny przez Parakeet listy rozpoznają modlitwę. Żadnego nie sprawdziliśmy. Listy nie obejmują łaciny spoza stałych tekstów.

### B. Tłumacz

Punkt odniesienia na procesorze: Hy-MT2 1,8B Q8, 1,9 GB.

| Kandydat | Co zastępuje | Rozmiar | RAM | Licencja | Silnik | Ryzyko | Decyzja |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Hy-MT3 1,8B Q4_K_M](https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF) | Hy-MT2 1,8B Q8 | 1,35 GB | nie zmierzono | Apache-2.0 | llama.cpp | jakości Q4_K_M nie sprawdziliśmy | **Testować** |
| [Hy-MT2 1,8B Q4_K_M](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF) | Hy-MT2 1,8B Q8 | 1,1 GB | **nasz pomiar:** ok. 0,75 GB mniej niż Q8 | Apache-2.0 | llama.cpp | jakość niesprawdzona | **Testować** |
| [Hy-MT3 7B IQ1_S–IQ2_M](https://huggingface.co/mradermacher/Hy-MT3-7B-i1-GGUF) | Hy-MT2 1,8B na karcie 6 GB i ze zintegrowaną grafiką (16 GB RAM) | 1,85–2,7 GB | nie zmierzono | Apache-2.0 | llama.cpp | na samym procesorze raczej za wolny; wariantów poniżej IQ2 nie testowaliśmy | **Czekać** |
| [Hy-MT2 1,8B 2-bit](https://huggingface.co/tencent/Hy-MT2-1.8B-2Bit-GGUF), [1,25-bit](https://huggingface.co/tencent/Hy-MT2-1.8B-1.25Bit-GGUF) i [Hy-MT3 1,8B 1,25-bit](https://huggingface.co/AngelSlim/Hy-MT3-1.8B-1.25bit-GGUF) | Hy-MT2 1,8B Q8 | 0,46–0,6 GB | nie zmierzono | Apache-2.0 | llama.cpp ze zmianami | [PR 22836](https://github.com/ggml-org/llama.cpp/pull/22836) (1,25-bit) jest otwarty i przyspiesza tylko procesory ARM | **Czekać** |
| [Hy-MT2 1,8B StreamRevise](https://huggingface.co/febilly/Hy-MT2-1.8B-StreamRevise-v4-GGUF) | Hy-MT2 1,8B | 1,07 GB | nie zmierzono | do sprawdzenia | nie podano | uczony tylko dla chińskiego, angielskiego i japońskiego | **Odrzucić** jako model; pomysł (poprawianie w trakcie mówienia) do #889 |

**Nasz pomiar** dla Hy-MT2 Q4_K_M: zdanie o 35–40% szybciej niż w Q8.

W [ADR-0142](0142-wiekszy-tlumacz-na-karcie.md) (**nasz pomiar**) Hy-MT3 1,8B **w Q8** dał 19 zdań o złym sensie na 120, a Hy-MT2 1,8B Q8 – 28. Tamten ADR uznał tę poprawę za graniczną z błędem pomiaru. Wynik nie mówi nic o Q4_K_M.

### C. Głos i filtr szumu

| Kandydat | Co zastępuje | Rozmiar | RAM | Licencja | Silnik | Ryzyko | Decyzja |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Supertonic 3 w jednym pliku](https://huggingface.co/cstr/supertonic-3-GGUF) | Supertonic 3 ONNX (ok. 400 MB) | 200 MB | nie zmierzono | nie podano; Supertonic ma OpenRAIL-M | CrispASR | osobny silnik; głos nie jest głównym problemem | **Czekać** (niski priorytet) |
| [Chatterbox Q4 na procesor](https://huggingface.co/roman220220/chatterbox-multilingual-codec-cpp-Q4-GGUF) | Supertonic na procesorze | 0,65 GB | nie zmierzono | nie podano | codec.cpp | autor podaje ok. 23 s pracy na 5 s mowy (2 rdzenie z 2014 r.) | **Odrzucić** na słabe komputery |
| [DPDFNet Q8](https://huggingface.co/ArifiLabs/DPDFNet-GGUF) | dzisiejszy filtr szumu (12 MB) | 4 MB | nie zmierzono | nie podano | nie podano | dzisiejszy filtr jest już mały | **Czekać** (niski priorytet) |

### D. Zasoby religijne

Modele „katolickie” i „biblijne” na Hugging Face to angielskie czaty, np. [Qwen3.8 27B Catholic Moral](https://huggingface.co/LoganSystemz/Qwen3.8-27B-Catholic-Moral-GGUF) (od 16,7 GB). Nie tłumaczą i są za duże: **odrzucić**. Niczego nie zastępują.

Zbiory nie są modelami, więc nie mają silnika ani kosztu RAM w aplikacji. Zastąpić niczego nie mają: mogą tylko dać dane do #889. Rozmiaru w bajtach zgłoszenie nie podaje.

| Zbiór | Zawartość (autorzy) | Licencja | Ryzyko | Decyzja |
| --- | --- | --- | --- | --- |
| [sermonindex/bible](https://huggingface.co/datasets/sermonindex/bible) | Biblia w 1004 językach, werset do wersetu; pary z francuskim, włoskim, łaciną i polskim | osobna dla każdego przekładu | nie każdy przekład wolno użyć | **Testować** po #889, najpierw sprawdzić prawa; najciekawszy |
| [french-open-data/la-bible](https://huggingface.co/datasets/french-open-data/la-bible) | Biblia po francusku | Licence Ouverte 2.0 | zawartość niesprawdzona | **Czekać** |
| [jam963/parallel-catholic-bible-versions](https://huggingface.co/datasets/jam963/parallel-catholic-bible-versions) | katolickie przekłady, łacina i angielski | CC0 | bez polskiego | **Czekać** |
| [grosenthal/latin_english_translation](https://huggingface.co/datasets/grosenthal/latin_english_translation) | łacina i angielski, ponad 100 tys. par | MIT | łacina tylko pośrednio przez angielski | **Czekać** |
| [CatholicCorpus](https://huggingface.co/datasets/CatholicCorpus/catholiccorpus-text) | teksty Kościoła: łacina 60%, angielski 25%, greka 15% | mieszana | bez par | **Czekać** (słownictwo łacińskie) |
| [religious-radio-corpus](https://huggingface.co/datasets/pew-data-labs/religious-radio-corpus) | zapisy audycji religijnych po angielsku | CC-BY-4.0 tylko na opracowanie, nie na audycje | prawa niejasne | **Odrzucić** |
| [open-bible-resources](https://huggingface.co/datasets/davidguzmanr/open-bible-resources) | nagrania Biblii, także po polsku | nie podano | brak praw do użycia | **Odrzucić**, dopóki prawa nie są wyjaśnione |
| [Biblia Nowego Świata (PL)](https://huggingface.co/datasets/k-mktr/biblia_nowego_swiata_pl) | przekład Świadków Jehowy | prawa zastrzeżone | inny w treści („Słowo był bogiem”) | **Odrzucić** |

Przy każdym przekładzie Biblii sprawdzamy, czy jest zgodny z nauką katolicką i czy wolno go użyć.

### Kolejność prób

1. Whisper small Q8: najmniej pracy, zysk ok. 0,2 GB RAM.
2. Hy-MT3 1,8B i Hy-MT2 1,8B w Q4_K_M: test na ślepo na zdaniach z mszy.
3. Parakeet Ultra: te same fragmenty mszy, potem decyzja o drugim silniku.
4. Zbiory z części D: tylko po wznowieniu #889.

Każda próba to najwyżej 5 minut nagrania: fragment od 27:00 i potwierdzenie na innym fragmencie.

Przyjęcie modelu, nowego silnika albo zmiana obsługi łaciny wymaga nowego ADR-a.

## Konsekwencje

### Pozytywne

- Znamy kolejność prób i warunek przyjęcia, zanim cokolwiek pobierzemy.
- Pierwsza próba może dać ok. 0,2 GB wolnego RAM bez nowego źródła modelu.

### Negatywne / koszty

- Próby wymagają czasu i zgody właściciela na pobranie.
- Parakeet oznacza utrzymanie drugiego silnika i osobne rozwiązanie dla łaciny.
- Liczby autorów mogą się nie potwierdzić na mszy.

### Neutralne

- Dane z kart modeli mają datę 2026-12-28 i mogą się zmienić.
- Szukane słowa to m.in.: catholic, liturgy, liturgie, messe, homily, homélie, kazanie, modlitwa, biblia, sermon, church, prayer, vatican, bible, latin translation.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostać przy dzisiejszych modelach bez prób | Słaby komputer nie dostałby zysku w pamięci i szybkości. |
| Od razu wymienić modele na podstawie kart autorów | To nie nasze pomiary; ADR-0142 wymaga testu na ślepo. |
| Czat „katolicki” albo „biblijny” jako tłumacz | Nie tłumaczy i jest za duży. |

## Powiązane

- Issues: #968, #889, #899
- ADR-y: [0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md), [0134](0134-tryb-lokalny-bez-karty-graficznej.md), [0142](0142-wiekszy-tlumacz-na-karcie.md), [0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md), [0149](0149-modlitwa-mimo-przeslyszen.md), [0153](0153-pelne-teksty-mszy-i-modlitw-w-tabelach.md)
