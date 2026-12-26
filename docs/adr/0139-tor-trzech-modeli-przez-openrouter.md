# ADR-0139: Ten sam tor trzech modeli przez OpenRouter

- **Status:** Proponowany
- **Data:** 2026-12-26
- **Decydenci:** właściciel (zlecenie, wybór głosu, zasada wyboru toru), agent (pomiar i dobór modeli)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #672
- **Zmienia po akceptacji:** [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md) pkt 1 i 5 (zapas włącza się sam) oraz [ADR-0129](0129-gpt-realtime-mini-przez-openrouter.md): podstawą trybu online są trzy modele, a mowa na mowę zostaje do ręcznego wyboru

## Kontekst

Tor lokalny (filtr, rozpoznanie, tłumaczenie, głos) działa dobrze, ale szybki jest tylko z kartą graficzną. Na słabszym komputerze przydałby się ten sam tor na modelach z internetu. [ADR-0129](0129-gpt-realtime-mini-przez-openrouter.md) wybrał jeden model mowa na mowę. Kosztuje 1,40–1,82 USD za godzinę, a jego filtr treści raz przerwał modlitwę.

Badania przemawiają za osobnymi modelami:

- Porównanie 6 modeli mowy z 16 innymi układami w 13 parach językowych: [układ osobnych modeli jest ogółem najpewniejszy](https://aclanthology.org/2026.tacl-1.89/), także przy szumie i długiej mowie.
- Układ osobnych modeli wybierały zespoły w konkursach tłumaczenia na żywo [IWSLT 2025](https://arxiv.org/abs/2505.24016) i [IWSLT 2026](https://arxiv.org/abs/2606.17255). Nie jest to rozstrzygnięte: [jeden zespół](https://aclanthology.org/2026.iwslt-1.27/) pokazał lepszy wynik jednego modelu.
- Kolejność modeli tłumaczących w testach automatycznych [bywa inna niż w ocenie ludzi](https://aclanthology.org/2025.wmt-1.22/), dlatego przekłady przeczytaliśmy, zamiast liczyć punkty.

## Decyzja

Przyjmujemy w trybie online ten sam układ trzech modeli co lokalnie, przez OpenRouter, włączany tylko według zasady poniżej.

### Kiedy online, a kiedy lokalnie

Zasada właściciela z 2026-12-26. Tryb lokalny jest domyślny. Modele online działają tylko, gdy nadawca włączył zgodę „Pozwalam używać modeli online”, a do tego zachodzi jeden z przypadków:

- komputer nie uruchomi modeli lokalnych;
- tor online jest na tym komputerze **i szybszy, i lepszy** od lokalnego.

Program rozstrzyga to po tym, co mieści się na karcie ([ADR-0134](0134-tryb-lokalny-bez-karty-graficznej.md)), a nie mierzy tego przed mszą:

| Komputer | Lokalnie, czas po końcu wypowiedzi | Online, zmierzone | Ze zgodą wybieramy |
| --- | --- | --- | --- |
| Wszystko na karcie | ok. 1,2 s | 2,9 s | lokalnie |
| Tłumaczenie na procesorze | ok. 2,7 s | 2,9 s | lokalnie |
| Wszystko na procesorze | ok. 4,5 s | 2,9 s | online |
| Za mało pamięci na modele | nie działa | 2,9 s | online |

„Lepszy” oznacza tu rozpoznawanie mowy: na procesorze liczy Whisper small, słabszy od modelu, który sprawdziliśmy. Jakości tłumaczenia i głosu na procesorze nie porównaliśmy z online.

- Zgoda dotyczy każdego trybu online, także zapisanego wcześniej i wybranego ręcznie. Bez niej nic nie wychodzi z komputera. Domyślnie jest wyłączona.
- W trakcie mszy awarię silnika najpierw naprawia tor lokalny (ponowny start, potem procesor, ADR-0134). Na online program przechodzi dopiero, gdy to się nie uda, i tylko gdy nadawca zatwierdził koszt przed startem.
- Zerwany internet przełącza na tor lokalny, jeśli komputer go uruchomi. Okno pokazuje, który tor działa.

### Modele

[PLANOWANE] Tryb „OpenRouter” to ten sam tor co lokalny, z innymi modelami:

| Krok | Model | Zapas |
| --- | --- | --- |
| Koniec wypowiedzi | filtr DPDFNet i nasz detektor, na komputerze nadawcy | — |
| Rozpoznanie | `cohere/transcribe-2` | `microsoft/mai-transcribe-2.5` |
| Stałe części mszy | nasza tabela ([ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md)) | — |
| Tłumaczenie | `openai/gpt-6.1-terra` bez rozumowania, z dwoma poprzednimi fragmentami i słowniczkiem | `openai/gpt-6-luna` |
| Głos | `microsoft/mai-voice-2.1-flash` | `google/gemini-3.8-flash-lite-tts` |

1. Model rozpoznający dostaje oryginał, a nie dźwięk po filtrze.
2. Dźwięk wysyłamy jako MP3, a połączenie trzymamy otwarte. Rozpoznanie trwa wtedy 0,62 s zamiast 1,11 s, a tłumaczenie 1,04 s zamiast 1,19 s.
3. Używamy tylko dostawców, którzy nie przechowują danych i nie uczą na nich modeli (`provider.zdr`, `data_collection: deny`). Spośród nich wybieramy najszybszego. Wszystkie modele z tabeli mają takiego dostawcę (stan na 2026-12-26: Cohere, OpenAI, Azure, Google).
4. Dwa błędy z rzędu przełączają krok na model zapasowy do końca transmisji, a okno to pokazuje.
5. Klucz idzie tylko w nagłówku. Przed startem okno pokazuje koszt i prosi o potwierdzenie, jak w ADR-0129.
6. GPT-Realtime 2.1 mini zostaje do ręcznego wyboru.

Kod powstanie po akceptacji, po uznaniu toru lokalnego za gotowy i po sprawdzeniu umów o powierzeniu danych (patrz konsekwencje).

## Pomiar, 2026-12-26

Te same fragmenty mszy, z tego samego komputera, po jednym przebiegu.

### Rozpoznanie

Błędne słowa na 222 (2 minuty Ewangelii): dźwięk czysty, z trzaskami, z mocnymi trzaskami i przesterowaniem. Czas dotyczy WAV i nowego połączenia. Surowych nagrań i skryptów nie ma w repo ze względu na prawa autorskie do nagrania.

| Model | Czysty | Trzaski | Mocne trzaski | Czas (mediana) | USD/h |
| --- | --- | --- | --- | --- | --- |
| **Cohere Transcribe 2** | 7 | 13 | **8** | 1,21 s | 0,09 |
| MAI-Transcribe 2.5 | 8 | 9 | 18 | 0,99 s | 0,11 |
| Cohere Transcribe 2 Nano | 8 | 13 | 25 | 0,86 s | 0,03 |
| Parakeet Ultra | 10 | 14 | 24 | 1,07 s | 0,06 |
| Deepgram Nova-3 | 8 | 16 | 30 | 1,02 s | 0,26 |
| AssemblyAI Universal 3.6 Pro | 7 | 11 | 31 | 0,88 s | 0,30 |
| Inworld STT 1.5 | 10 | 21 | 33 | 1,13 s | 0,10 |
| Nemotron 3.5 Transcribe | 9 | 14 | 34 | 1,08 s | 0,06 |
| Voxtral Mini Transcribe 3.1 | 8 | 12 | 40 | 1,08 s | 0,19 |
| Voxtral Small Transcribe 3.1 | 8 | 10 | 44 | 1,07 s | 0,22 |
| GPT Transcribe | 11 | 13 | 45 | 1,13 s | 0,31 |
| Gemini 3.5 Transcribe | 9 | 32 | 47 | 1,50 s | 0,23 |
| Whisper large-v3-turbo | 9 | 30 | 78 | 1,23 s | 0,03 |
| Grok STT 2.0 | 11 | 37 | 83 | 0,96 s | 0,10 |

- Przy silnym wietrze, średnim tłumie i mocnych trzaskach razem (666 słów), cięte tak jak w aplikacji: Cohere 49 błędów z oryginału i 54 z dźwięku po filtrze, MAI 62 i 64. Lokalny Whisper z domieszką ([ADR-0138](0138-domieszka-oryginalu-po-filtrze-szumu.md)): 133.
- Producent podaje podobną przewagę: na [nagraniach z dalekich mikrofonów](https://www.i-scoop.eu/cohere-transcribe-2/) (omówienie prasowe) Cohere myli 13,3% słów, a większy Whisper large-v3 20,3%. Niezależnych testów jeszcze nie ma.

### Tłumaczenie

24 fragmenty kazania i 26 fragmentów czytania i Ewangelii, ocenione przez agenta. Czas i koszt dotyczą kazania.

| Model | Czas (mediana) | 95% poniżej | USD/h | Ocena |
| --- | --- | --- | --- | --- |
| Claude Sonnet 5.6 | 0,95 s | 1,08 s | 0,61 | najlepszy, płynnie ciągnie urwane zdania |
| **GPT-6.1 Terra** | 1,16 s | 1,47 s | 0,21 | prawie tak samo dobry, język biblijny, jeden błąd rodzaju |
| GPT-6 Luna | 0,77 s | 0,94 s | 0,02 | dobry, trzy razy powtórzył lub dopowiedział słowa |
| DeepSeek 4.1 Flash | 0,48 s | 0,71 s | 0,10 | najszybszy, gubi odmianę przy urwanych zdaniach |
| Hunyuan 4.1 Flash | 1,39 s | 4,32 s | 0,03 | błędy odmiany, nierówny czas |
| Claude Haiku 5.5 | 0,90 s | 1,24 s | 0,04 | odpada: powtarza poprzednie zdania i raz dodał własny komentarz |
| Gemini 3.8 Flash | 4,59 s | 11,96 s | 0,13 | dobry, za wolny |
| Gemini 4 Hydrogen | 5,70 s | 14,77 s | 2,52 | za wolny, rozumowania nie da się wyłączyć |
| Hy-MT2 (jak lokalnie) | ok. 1 s | — | poniżej 0,01 | odpada: limit zapytań odrzucił do połowy zdań |

Terra zamiast Sonneta, bo jakość jest zbliżona, a koszt trzy razy niższy. Przy tak małej próbie decyduje odsłuch właściciela.

### Głos

Właściciel wybrał MAI-Voice 2.1 Flash 2026-12-25 po odsłuchu. Pierwszy dźwięk po 0,42 s (Gemini Flash Lite 0,47 s), bez błędów wymowy w 8 zdaniach.

### Cały tor

16 wypowiedzi z trzaskami: od pierwszego słowa do polskiego głosu 7,4 s (mediana), 10,1 s (95%). Po końcu wypowiedzi: rozpoznanie 1,1 s, tłumaczenie 1,2 s, głos 0,6 s. Tor lokalny na karcie ma razem ok. 5,8 s. MP3 i stałe połączenie powinny skrócić tor o ok. 0,6 s (0,49 s i 0,15 s z punktu 2); całości z tymi zmianami jeszcze nie zmierzono.

| Tor | Koszt 1 h ciągłej mowy | Od słowa do głosu |
| --- | --- | --- |
| **Cohere + Terra + MAI-Voice** | ok. 0,80 USD | 7,4 s |
| Z tłumaczem Luna | ok. 0,60 USD | ok. 7,0 s (szacunek) |
| Z tłumaczem Sonnet | ok. 1,20 USD | ok. 7,2 s (szacunek) |
| GPT-Realtime 2.1 mini (ADR-0129) | 1,40–1,82 USD | 6,3–7,2 s |
| Lokalny, wszystko na karcie | 0 USD | ok. 5,8 s |
| Lokalny, wszystko na procesorze | 0 USD | ok. 9 s (szacunek) |

Głos to ok. 0,50 USD z tej kwoty: 34 tys. znaków na godzinę po 15 USD za milion.

## Konsekwencje

### Pozytywne

- Na komputerze bez karty jest szybszy od lokalnego, a przy złym dźwięku znacznie lepiej rozpoznaje mowę.
- Tańszy od GPT-Realtime o 40–55%. Każdy krok można wymienić osobno.
- Wspólne z trybem lokalnym: cięcie, stałe części mszy, słowniczek i nadrabianie opóźnienia.

### Negatywne / koszty

- Głos i tekst mszy trafiają do OpenRouter oraz do Cohere, OpenAI i Microsoftu, a przy zapasie także do Google. W intencjach mogą paść nazwiska i informacje o zdrowiu.
- Przed napisaniem kodu trzeba sprawdzić umowy powierzenia z tymi firmami i dopisać je do [rejestru RODO](../architecture/rodo.md). Bez tego tryb nie wchodzi do wydania.
- Bez internetu i bez toru lokalnego tłumaczenie staje.
- Wolniejszy od lokalnego na karcie o ok. 1,6 s (po poprawkach z punktu 2 ok. 1 s), bo każde zdanie jedzie przez sieć trzy razy.
- Mała próba: 2 minuty Ewangelii i ok. 100 sekund kazania. Przed wdrożeniem potrzebna próba na 40 minutach.

### Neutralne

- Tryby mowa na mowę zostają w programie. Ich kodu nie ruszamy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Jeden model mowa na mowę | Droższy, filtr treści przerywa modlitwę, nie da się wstawić oficjalnych tekstów mszy. |
| Te same modele co lokalnie | Whisper źle znosi trzaski (30 i 78 błędów), a Hy-MT2 ma za niski limit zapytań. |
| Fish, ElevenLabs, Muse, Qwen Omni | Wykluczone przez właściciela po wcześniejszych próbach. |

## Powiązane

- [ADR-0128](0128-mowa-na-mowe-przez-openrouter.md), [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), issue #672
