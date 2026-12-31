# ADR-0163: Modele i reguły toru OpenRouter

- **Status:** Proponowany
- **Data:** 2026-12-31
- **Decydenci:** agent, do akceptacji właściciela
- **Dotyczy:** `apps/broadcaster/src/openrouter_adapters.rs`, `apps/broadcaster/src/online_adapters.rs`, `apps/broadcaster/src/live.rs`, `apps/broadcaster-desktop`, issue #672
- **Zmienia:** kolejność „umowy przed kodem”, punkty 2 i 4 oraz zapasowego tłumacza z [ADR-0139](0139-tor-trzech-modeli-przez-openrouter.md), a dla zestawu OpenRouter także punkt 3 z [ADR-0152](0152-rozwiazania-lokalne-w-trybie-online.md)

## Kontekst

ADR-0139 wybrał trzy modele przez OpenRouter, ale kod nie powstał. Przez OpenRouter działały tylko tłumaczenie tekstu i mowa na mowę. Domyślny tłumacz `google/gemini-2.5-flash-lite` przestał działać: żaden jego dostawca nie spełnia warunku „bez przechowywania danych”, więc OpenRouter odpowiada błędem 404.

Właściciel zlecił 2026-12-31 tor, który działa tak dobrze jak lokalny i poprawnie tłumaczy mszę z modlitwami.

## Decyzja

Przyjmujemy nowy zestaw „Trzy modele (OpenRouter)”, domyślny dla nowych instalacji. Zapisanych ustawień nie zmieniamy.

| Krok | Model | Zapas |
| --- | --- | --- |
| Koniec wypowiedzi | filtr DPDFNet i detektor jak w trybie lokalnym | bez filtra |
| Rozpoznanie | `cohere/transcribe-2` | `microsoft/mai-transcribe-2.5` |
| Stałe części mszy | tabela z [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md) | — |
| Tłumaczenie | `openai/gpt-6.1-terra` bez rozumowania | `deepseek/deepseek-v4.1-flash-1214` |
| Głos | `microsoft/mai-voice-2.1-flash` | `google/gemini-3.8-flash-lite-tts` |

1. **Filtr szumu działa jak lokalnie.** Program pobiera go raz (11,6 MB) przy pierwszym starcie i czeka najwyżej 20 s. Gdy się nie uda, msza rusza bez filtra, a dziennik dostaje wpis `noise_filter_missing`.
2. **Cięcie jak lokalnie:** wypowiedź ma najwyżej 9 s. Dotyczy to też zestawu „Własny wybór”, jeśli jego rozpoznawanie nie działa strumieniowo.
3. **Zapas od razu.** Po błędzie to samo zdanie dostaje model zapasowy. Po dwóch takich zdaniach z rzędu modele zamieniają się miejscami, więc program może też wrócić do głównego. Zamianę widać w dzienniku sesji, nie w oknie. Głos urwany w środku zdania liczy się jako błąd, ale program nie powtarza tego zdania. Tłumaczenie puste albo urwane też jest błędem.
4. **DeepSeek zamiast Luny**, bo Terra i Luna to ta sama firma i zawiodłyby razem. Luna wstawiła też raz przypadkowe słowo.
5. **Kontrola długości.** Tłumacz dostaje polecenie, by nie dopowiadać modlitw z pamięci. Gdy przekład jest dłuższy niż 1,5 długości zdania plus 40 znaków, tłumaczy zapas.
6. **Nie podajemy języka przy rozpoznawaniu**, bo francuski psuje włoski i łacinę. Gdy odpowiedź przyjdzie w obcym alfabecie, program pyta jeszcze raz z włoskim.
7. **WAV zamiast MP3**, bez nowej zależności. Połączenie zostaje otwarte.

## Pomiary (2026-12-31)

Całe tory w czasie rzeczywistym na tych samych nagraniach. Tor lokalny liczył na karcie graficznej. Mediana i 95%, w sekundach:

| Fragment | Tor | Po końcu wypowiedzi | Od pierwszego słowa |
| --- | --- | --- | --- |
| Modlitwa wiernych, 300 s | lokalny | 1,6 / 3,2 | 3,9 / 7,9 |
| | OpenRouter bez filtra | 2,4 / 3,6 | 5,0 / 11,2 |
| | **OpenRouter z filtrem** | **2,3 / 4,5** | **4,7 / 9,2** |
| Modlitwa eucharystyczna, 240 s | lokalny | 3,2 / 6,9 | 8,0 / 11,1 |
| | OpenRouter bez filtra | 3,2 / 6,1 | 9,4 / 12,3 |
| | **OpenRouter z filtrem i kontrolą długości** | **3,0 / 6,6** | **8,3 / 10,8** |
| Ewangelia i kazanie, 240 s | lokalny | 1,9 / 3,2 | 5,4 / 8,4 |
| | OpenRouter bez filtra | 2,6 / 6,7 | 9,1 / 11,5 |
| | **OpenRouter z filtrem** | **2,4 / 5,3** | **6,4 / 8,6** |
| Inna msza, kazanie, 240 s | OpenRouter z filtrem | 3,1 / 5,1 | 8,0 / 9,5 |

Bez filtra detektor brał śpiew i organy za mowę: w pierwszym fragmencie wysłał 182 s dźwięku zamiast 70 s. Bez kontroli długości Terra raz dopowiedziała z pamięci dalszy ciąg modlitwy, a następne zdania czekały do 14 s.

Treść jest lepsza niż lokalnie. Zdanie „il prit la coupe” (wziął kielich) tor lokalny oddał jako „modli się do pucharu”, a „ceux qui les secourent” (którzy im pomagają) jako „którzy je nękają”. Tor OpenRouter przełożył oba poprawnie. Modlitwa eucharystyczna, Ewangelia i modlitwa wiernych brzmią językiem mszału i Biblii. Źle usłyszane „Credo in un angolo” z drugiej mszy wyszło jako „Wierzę w jednego Boga”. Na jej 240-sekundowym fragmencie z samym śpiewem i organami program milczał.

Modele z osobna (ocena agenta bez odsłuchu):

| Rozpoznanie, 1656 słów | Błędne słowa | Mediana |
| --- | --- | --- |
| **Cohere Transcribe 2, bez języka** | 3,1% | 0,60 s |
| Cohere Transcribe 2, z francuskim | 3,0% | — |
| MAI-Transcribe 2.5 | 4,2% | 0,70 s |
| Cohere Transcribe 2 Nano | 5,0% | — |

| Tłumaczenie, 134 fragmenty | Mediana | 95% | Uwagi |
| --- | --- | --- | --- |
| **GPT-6.1 Terra** | 1,21 s | 1,70 s | najlepsza jakość w tej cenie |
| Claude Sonnet 5.6 | 0,81 s | 2,04 s | podobna jakość, 3,5 raza drożej |
| GPT-6 Luna | 0,64 s | 1,07 s | jedno przypadkowe słowo |
| **DeepSeek 4.1 Flash** | 0,36 s | 0,70 s | dosłowny, słabszy styl biblijny |
| Mistral 5 Flash | 1,62 s | 3,73 s | 19 błędów odpowiedzi |

Próg z punktu 5 nie zatrzymał żadnego z 1188 zapisanych przekładów, a zatrzymałby jedyną zauważoną recytację.

## Konsekwencje

### Pozytywne

- Komputer bez karty graficznej dostaje tor o jakości nie gorszej niż lokalny na karcie.
- Stary tłumacz, który zwracał błąd 404, znika także z zestawu „Własny wybór”.

### Negatywne / koszty

- Godzina ciągłej mowy kosztuje około 0,80 USD (szacunek z ADR-0139). Okno pyta o zgodę przed startem.
- Głos z mszy wychodzi do kilku firm. Umów powierzenia danych nie sprawdzono. ADR-0139 wymagał tego przed napisaniem kodu; kod powstał wcześniej na zlecenie właściciela. Warunek „bez tego tryb nie wchodzi do wydania” zostaje, a scalenie do `master` publikuje wydanie próbne, więc przed scaleniem decyduje właściciel.
- Przy krótkich, urwanych zdaniach Terra czasem zmienia przypadek albo podmiot.
- Filtr przepuszcza czasem urywek śpiewu, a model robi z niego słowa (raz „Good morning”). Tor lokalny ma tę samą wadę.
- Nie sprawdzono: 40 minut na żywo, sali z publicznością i prawdziwej łaciny mówionej.

### Neutralne

- Zgody „Pozwalam używać modeli online” i samodzielnego wyboru toru z ADR-0139 ta zmiana nie dodaje.

## Rozważone alternatywy

| Alternatywa | Powód odrzucenia |
| --- | --- |
| Tor bez filtra szumu | Śpiew i organy trafiały do rozpoznawania, a limit 9 s ucinał zdania (tabela wyżej). |
| Tylko mowa na mowę ([ADR-0129](0129-gpt-realtime-mini-przez-openrouter.md)) | Droższa i bez tabeli modlitw. Zostaje do ręcznego wyboru. |
| Podany język francuski | Psuje włoski i łacinę, a zysk to 0,1 punktu procentowego. |

## Powiązane

- [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), [ADR-0137](0137-oficjalne-teksty-stalych-czesci-mszy.md), [ADR-0139](0139-tor-trzech-modeli-przez-openrouter.md), issue #672
