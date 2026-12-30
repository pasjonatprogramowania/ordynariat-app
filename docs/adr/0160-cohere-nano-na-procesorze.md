# ADR-0160: Cohere Transcribe 2.0 Nano zamiast Whisper small na procesorze

- **Status:** Proponowany
- **Data:** 2026-12-30
- **Decydenci:** agent, do akceptacji właściciela
- **Dotyczy:** `apps/broadcaster/src/local_adapters.rs`, `apps/broadcaster/src/models.rs`, `apps/broadcaster-desktop/src-tauri/src/lib.rs`, `infra/models/manifest.txt`, issue #1003
- **Zmienia:** model rozpoznawania na procesorze z [ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md) oraz, tylko na procesorze, punkt 1 z [ADR-0145](0145-jezyk-kazdego-zdania-i-cichy-mikrofon.md) i punkt 1 z [ADR-0157](0157-lzejszy-tlumacz-i-jedno-rozpoznanie-na-procesorze.md)

## Kontekst

Bez karty graficznej mowę rozpoznaje Whisper small. Myli co piąte słowo, a tłumacz tych błędów nie naprawi. Rozpoznanie jest też najwolniejszym etapem: w 40-minutowej próbie z ADR-0157 mediana wyniosła 1,6 s z 5,5 s całego opóźnienia.

Cohere Transcribe 2.0 Nano to otwarty model (Apache-2.0) wydany w formacie GGUF. Działa w `llama-server` b13581, który program już pobiera dla tłumacza.

## Decyzja

Przyjmujemy Cohere Transcribe 2.0 Nano Q8 wszędzie tam, gdzie mowę rozpoznaje procesor, także po awarii karty. Na karcie zostaje Whisper turbo.

1. **Silnik:** drugi proces `llama-server` z plikiem `--mmproj`, bez karty (`-ngl 0 --device none --no-mmproj-offload`). Liczba wątków jak w ADR-0157 pkt 2.
2. **Pliki:** `ggml-org/cohere-transcribe-2.0-nano-GGUF`, wersja `b136349f147af4160b079e667e00601eda37a4a8`, razem 473 MB zamiast 488 MB.
3. **Najpierw język mszy, potem ewentualnie włoski.** Program pyta `/v1/chat/completions` z poleceniem systemowym `<|clean|><|fr|>`, gdzie `fr` to język mszy z ustawień. Gdy średnia `logprob` odpowiedzi jest niższa niż −0,10, pyta drugi raz z `<|it|>`. Włoski wygrywa, gdy jego średnia jest wyższa o więcej niż 0,03. Dziennik sesji zapisuje wybrany język. Gdy językiem mszy jest włoski, drugiego pytania nie ma. `clean` pomija „euh” i powtórzenia.
4. **Próg pewności:** gdy wybrana odpowiedź ma średnią `logprob` niższą niż −0,35, program odrzuca fragment i zapisuje to w dzienniku. Obecny filtr transkryptu zostaje.
5. **Próg RAM-u się nie zmienia:** 700 MB na rozpoznawanie.
6. **Whisper small znika z pobierania** w tej samej zmianie, bo próba łaciny wypadła lepiej niż dla niego. Warunkiem scalenia jest próba na żywo.

## Pomiary (2026-12-30)

Ryzen 7 6800H, 4 wątki. Dźwięk podzielony i odszumiony jak w programie. Wzorce poprawiał agent z kontekstu i znanych czytań, bez odsłuchu, a punktem wyjścia był zapis Whispera large-v3.

**Dokładność.** Dwóch księży i lektorka, czytania, Ewangelia i cztery fragmenty kazań, 1656 słów:

| Model | Błędne słowa | Mediana na fragment |
| --- | --- | --- |
| Whisper small, procesor | 20,5% | 0,92 s |
| Whisper turbo, karta | 6,0% | 0,18 s |
| Nano, `verbatim`, bez języka | 4,5% | 0,39 s |
| Nano, `clean`, bez języka | 3,7% | 0,43 s |
| Nano, `clean`, francuski | 3,6% | 0,37 s |

**Łacina.** 18 stałych modlitw (166 słów) przeczytanych głosem syntetycznym z włoską wymową. Błędne słowa: Nano z regułą z pkt 3 69, Whisper small z podaną łaciną 120, Whisper turbo z podaną łaciną 51. Prawdziwego nagrania mówionej łaciny nie było.

**Hałas.** Dwa czytania z innej mszy, każde w pięciu wersjach (czyste, pogłos, trzaski, wiatr, tłum): Nano 9% błędnych słów, turbo 13%, small 29%. Nano liczono tu przez `/v1/audio/transcriptions`, bez reguły i progu.

**Język.** 33 fragmenty włoskiej modlitwy eucharystycznej (326 słów, wzorcem jest zapis z podanym włoskim) i 165 fragmentów francuskich (1656 słów):

| Sposób | Różnice, włoski | Błędy, francuski | Drugie pytanie, francuski |
| --- | --- | --- | --- |
| zawsze francuski | 35 | 59 | brak |
| **reguła z pkt 3** | **7** | **59** | **14 ze 165** |
| bez podanego języka | 4 | 61 | brak |

Regułę dobrano na tych samych fragmentach. Na innych czytaniach, w większości zaszumionych (205 fragmentów, 1878 słów, bez jednego nagrania z tłumem), drugie pytanie padło 24 razy i dołożyło jeden błąd.

**Śpiew i cisza.** Podział dźwięku przepuścił 0 fragmentów ze 110 s śpiewu na jednej mszy i 1 ze 125 s psalmu na drugiej. Ten jeden miał zmyślony tekst i pewność −0,67, więc próg go odrzuca. Model pytany o śpiew wprost, z pominięciem podziału, zmyśla częściej i próg nie łapie wszystkiego.

**Próg −0,35.** Dobrany na 168 fragmentach, sprawdzony na innych: z 85 fragmentów kazań odrzucił 1 (przekręcony), z 226 fragmentów czytań, w większości zaszumionych, 4 (wszystkie przekręcone).

**Pamięć.** Szczyt 0,7 GB pamięci fizycznej, 1,0 GB prywatnej (Whisper small: 1,2 GB prywatnej).

## Konsekwencje

### Pozytywne

- Na procesorze błędów jest ok. 5 razy mniej (w hałasie ok. 3 razy), a rozpoznanie trwa ponad 2 razy krócej.
- Francuskie zdanie zwykle wymaga jednego pytania.
- Nie dochodzi nowy silnik do pobrania.

### Negatywne / koszty

- Łaciny nie ma w opisie modelu, a sprawdzono ją tylko na głosie syntetycznym. Myli w niej ok. 40% słów.
- Po awarii karty rozpoznawanie przechodzi w trakcie mszy na inny program i inny adres (`llama-server` zamiast `whisper-server`). Wymaga to osobnego testu.
- Progi −0,10 i 0,03 zmierzono tylko dla mszy francuskiej, a całość tylko na Windows.
- Pamięć fizyczna Nano równa się progowi 700 MB, więc zapasu w tej liczbie nie ma.
- Inne języki niż francuski i włoski (np. niemiecki albo polski z ADR-0145) nie są na procesorze wybierane osobno.
- Zdanie niepewne i włoskie kosztuje drugie pytanie, ok. 0,4 s.
- Dźwięk w `llama-server` jest oznaczony jako eksperymentalny. Zmiana wersji silnika wymaga powtórzenia testu na prawdziwym silniku.
- Próg pewności zależy od modelu. Po zmianie modelu trzeba go dobrać od nowa.
- Całego toru nie sprawdzono na prawdziwym słabym laptopie, tylko na mocnym procesorze ograniczonym do 4 rdzeni.
- Każda instalacja, także z kartą, musi pobrać 473 MB, zanim tryb lokalny znowu ruszy.

### Neutralne

- Na karcie Nano może zwolnić pamięć dla większego tłumacza. To osobna decyzja po pomiarze.

## Próba 40 minut (2026-12-30)

Ten sam fragment prawdziwej mszy od 27:00, w czasie rzeczywistym, cały tor na 4 rdzeniach, lżejszy tłumacz, głos z 8 krokami. Opóźnienie od końca zdania do polskiego głosu.

| | Whisper small | Cohere Nano |
| --- | --- | --- |
| Mediana | 6,9 s | 4,4 s |
| 95% zdań poniżej | 13,0 s | 9,3 s |
| Najgorsze | 17,9 s | 14,7 s |
| Mediana w kolejnych 10 minutach | 6,6 / 5,8 / 5,9 / 8,9 s | 3,6 / 3,8 / 4,6 / 6,6 s |
| Rozpoznawanie, mediana | 2,2 s | 0,4 s |
| Pamięć prywatna, najwięcej | 4,0 GB | 2,7 GB |
| Zgubione zdania | 4 | 0 |

- Silnik nie zawiódł ani razu.
- Zaległość nie narastała bez końca: między 15. a 20. minutą mediana wróciła do 2,5 s. Koniec był jednak wolniejszy (7,3 s w ostatnich 5 minutach), tak samo jak z Whisperem.
- Próg pewności odrzucił 3 krótkie wypowiedzi (1–2 słowa), z wynikiem od −0,37 do −0,82.
- Próba szła na kodzie pomiarowym sprzed poprawek z recenzji. Poprawki zmieniły tylko zachowanie przy pustej albo nieudanej drugiej odpowiedzi.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Whisper turbo na procesorze | Większy i wolniejszy, a w próbie mniej dokładny od Nano. |
| Cohere Transcribe 2.0 (pełny) | 2,3 GB; za duży dla komputera z 8 GB. |
| TinyASR | Gorszy wynik dla francuskiego i osobny plik na każdy język. |
| Bez podanego języka (`<\|unklang\|>`) | Jedno pytanie na wszystko, ale kilka francuskich zdań zapisał po angielsku, a pojedyncze po arabsku i japońsku. |

## Powiązane

- Issues: #1003, #970, #583
