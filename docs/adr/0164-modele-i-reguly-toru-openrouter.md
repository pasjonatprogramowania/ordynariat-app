# ADR-0164: Modele i reguły toru OpenRouter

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

### Ceny i opóźnienia modeli

Jeden przelicznik dla wszystkich: **USD za godzinę ciągłej mowy**. Taka godzina to 877 zdań do tłumacza i około 41 600 znaków polskiego tekstu (średnia z trzech fragmentów mszy). Ceny z cennika OpenRouter z 2026-12-31, koszt tłumaczenia z rachunku za 16 tych samych zdań. Jakość ocenił agent, bez odsłuchu.

| Rozpoznanie | Cennik | USD za godzinę mowy | Mediana / 95% | Uwagi |
| --- | --- | --- | --- | --- |
| **Cohere Transcribe 2** | 0,000025 USD/s | 0,09 | 0,60 / 0,88 s | 3,1% błędnych słów, z podanym francuskim 3,0% |
| **MAI-Transcribe 2.5** (zapas) | 0,10 USD/h | 0,10 | 0,70 / 1,70 s | 4,2% |
| Cohere Transcribe 2 Nano | 0,00000833 USD/s | 0,03 | 0,71 / 2,13 s | 5,0% |
| Google Chirp 3 | 0,000267 USD/s | 0,96 | 2,11 / 2,81 s | sprawdzony tylko na łacinie |

| Tłumaczenie | Cennik: wejście / wyjście za mln tokenów | USD za godzinę mowy | Mediana / 95% | Uwagi |
| --- | --- | --- | --- | --- |
| **GPT-6.1 Terra** | 1 / 5 USD | 0,38 | 1,14 / 1,53 s | najlepsza jakość w tej cenie |
| **DeepSeek 4.1 Flash 1214** (zapas) | 0,15 / 0,60 USD, w części godzin 2 razy więcej | 0,08 | 0,39 / 0,63 s | dosłowny, słabszy styl biblijny |
| GPT-6 Luna | 0,10 / 0,50 USD | 0,04 | 0,64 / 1,06 s | jedno przypadkowe słowo |
| Claude Sonnet 5.6 | 2 / 10 USD | 1,33 | 0,81 / 2,04 s | podobna jakość, 3,5 raza drożej |
| Gemini Helium | 1,50 / 7,50 USD | 0,71 | 1,04 / 1,52 s | dwa razy droższy od Terry |
| Kimi K3.2 Flash | 0,30 / 1,20 USD | 0,13 | 1,00 / 1,45 s | nie wybrany, bez pełnej oceny jakości |
| Mistral 5 Flash | 0,08 / 0,24 USD | 0,10 | 1,73 / 4,23 s | 19 błędów odpowiedzi na 134 |

| Głos | Cennik | USD za godzinę mowy | Pierwszy dźwięk: mediana / 95% |
| --- | --- | --- | --- |
| **MAI-Voice 2.1 Flash** | 15 USD za mln znaków | 0,62 | 0,42 / 0,71 s |
| **Gemini 3.8 Flash Lite TTS** (zapas) | 0,50 / 6 USD za mln tokenów | 0,59 | 0,41 / 0,66 s, 10 zdań |

**Cały tor: 1,09 USD za godzinę ciągłej mowy** (0,09 + 0,38 + 0,62). Śpiew, organy i cisza nic nie kosztują, bo filtr ich nie wysyła. W zmierzonych 13 minutach mszy mowa zajęła 53% czasu, więc godzina zegarowa kosztowała około 0,58 USD.

### Obciążenie komputera

Ta sama minuta mszy na laptopie z 16 wątkami, 32 GB RAM i kartą RTX 3070 Ti 8 GB. Program z silnikami, bez okna:

| | Chmura (OpenRouter) | Lokalnie (karta) |
| --- | --- | --- |
| Procesor, średnio / najwięcej | 2,2% / 2,9% | 3,9% / 7,4% |
| RAM | 51 MB | 3,8 GB |
| Pamięć karty (VRAM) | 0 | 4,9 GB |
| Karta graficzna, średnio / najwięcej | bez zmian (3%) | 18,5% / 100% |
| Pobór mocy karty, średnio / najwięcej | 14 W / 17 W (jak w spoczynku) | 48 W / 136 W |
| Internet: wysyłanie / pobieranie | 39 / 61 kB/s | niepotrzebny modelom |
| Pierwsze zdanie po starcie | 6 s | 16 s (wczytanie modeli) |

Próg z punktu 5 nie zatrzymał żadnego z 1188 zapisanych przekładów, a zatrzymałby jedyną zauważoną recytację.

## Konsekwencje

### Pozytywne

- Komputer bez karty graficznej dostaje tor o jakości nie gorszej niż lokalny na karcie.
- Stary tłumacz, który zwracał błąd 404, znika także z zestawu „Własny wybór”.

### Negatywne / koszty

- Godzina ciągłej mowy kosztuje 1,09 USD, a zmierzone fragmenty mszy około 0,58 USD za godzinę zegarową. Okno pyta o zgodę przed startem.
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
