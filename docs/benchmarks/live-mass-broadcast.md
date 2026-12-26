# Benchmark: transmisja tłumaczenia mszy (issue #583, część A)

- **Data pomiarów:** 2026-12-17
- **Skrypty:** [`tests/eval/live-mass/`](../../tests/eval/live-mass/) (`local.mjs`, `online.mjs`, `lib.mjs`, `chrf.mjs`, `glossary.json`), testy funkcji pomocniczych: `tests/unit/live-mass-bench.test.mjs`
- **Decyzja oparta na wynikach:** [ADR-0105](../adr/0105-transmisja-tlumaczenia-mszy.md)

Nagrania, modele i surowe wyniki (JSON, pliki WAV z TTS) leżą **poza repo** — prawa autorskie
nagrań i rozmiar modeli. W repo są tylko skrypty, krótki tekst referencyjny czytania i ten raport.

<!-- bench:start -->
Brak przebiegu — uruchom `npm run bench:live-mass` (patrz [`tests/eval/live-mass/README.md`](../../tests/eval/live-mass/README.md)).
<!-- bench:end -->

## Materiał testowy

| Plik | Język | Długość | Źródło | Referencja |
| --- | --- | --- | --- | --- |
| `homily_fr` | francuski | 190 s | homilia z YouTube (fragment) | transkrypcja Whisper large v3 turbo (przybliżona) |
| `homily_it` | włoski | 190 s | homilia z YouTube (fragment) | jw. |
| `song_fr_a`, `song_fr_b` | francuski | 150 s, 139 s | śpiew, YouTube | jw. |
| `synthetic-reading_fr` | francuski | 21 s | czytanie (Iz 11) odczytane syntezą mowy | tekst `data/fr_reading.txt` + tłumaczenie `data/pl_reading.txt` |

Nagrania z YouTube: `nm2BY3Os7kk`, `HjNJ3dQOF_o`, `JuY2uK6PZ9Y` (pobrane `yt-dlp`, 16 kHz mono).
Z każdego pliku skrypt wycina do 10 wypowiedzi (cisza ≥ 500 ms) i mierzy je jak potok na żywo.

**Ograniczenie:** WER dla nagrań z YouTube liczony względem Whispera large v3 turbo, nie względem
ręcznej transkrypcji — to miara zgodności dwóch modeli, nie bezwzględna jakość. Bezwzględny WER
i chrF++ są tylko dla czytania syntetycznego (3 wypowiedzi). Ocen 1–5 przez człowieka
(tłumaczenie, naturalność TTS) **nie wykonano** — do zrobienia przy pilotażu (sekcja „Do zrobienia”).

## Sprzęt

Laptop: NVIDIA GeForce RTX 3070 Ti Laptop GPU (8 GB VRAM), 16 wątków CPU, Windows 11.
Serwery natywne: CrispASR (Vulkan / CPU), `llama-server` z llama.cpp (Vulkan), `tts-server`
z codec.cpp (Vulkan / CPU). Bez Maca i bez laptopa bez GPU — profil „CPU” to ten sam laptop
z wyłączonym offloadem na GPU.

## Tabela 1. Tryb lokalny GPU (Vulkan)

Zestaw: STT `nemotron-3.5-asr-streaming-0.6b` Q8_0 → MT `Hy-MT2-1.8B` Q8_0 (glosariusz w prompcie)
→ TTS `Chatterbox Multilingual` Q8_0 + codec Q8_0. Opóźnienie e2e = koniec wypowiedzi → koniec
syntezy pierwszego fragmentu (bez bufora dystrybucji).

| Plik | WER | chrF++ | ASR RTF | TTS RTF | e2e p50 | e2e p95 | n |
| --- | --- | --- | --- | --- | --- | --- | --- |
| homily_fr | 0,10\* | — | 0,29 | 0,56 | 3,3 s | 9,8 s | 10 |
| homily_it | 0,31\* | — | 0,22 | 0,68 | 3,8 s | 6,3 s | 10 |
| song_fr_a | 0,55\* | — | 0,20 | 0,69 | 10,5 s | 12,1 s | 7 |
| song_fr_b | 0,53\* | — | 0,35 | 0,61 | 5,9 s | 10,0 s | 5 |
| synthetic-reading_fr | 0,15 | 0,40 | 0,35 | 0,40 | 7,0 s | 7,8 s | 3 |

\* względem Whispera large v3 turbo.

Zasoby (GPU): wczytanie modeli ASR 17,8 s, MT 17,7 s, TTS 11,7 s (równolegle); VRAM ASR 714 MiB,
MT 2153 MiB, TTS 1543 MiB — łącznie ok. 4,4 GB (pomiar `vramTotalMiB` całego GPU: 6166 MiB);
szczytowy RAM procesów: 516 / 2165 / 940 MiB. Restartów TTS: 0.

## Tabela 2. Tryb lokalny CPU (bez offloadu)

| Plik | WER | ASR RTF | TTS RTF | e2e p50 | e2e p95 |
| --- | --- | --- | --- | --- | --- |
| homily_fr | 0,10\* | 0,70 | 14,6 | 52 s | 273 s |
| homily_it | 0,32\* | 0,80 | 16,3 | 45 s | 123 s |
| song_fr_a | 0,49\* | 0,46 | 10,6 | 24 s | 45 s |
| song_fr_b | 0,53\* | 0,43 | 11,9 | 48 s | 65 s |
| synthetic-reading_fr | 0,16 | 0,74 | 12,3 | 74 s | 91 s |

Wniosek: STT działa na CPU w czasie rzeczywistym (RTF < 1), ale TTS Chatterbox na CPU jest
10–16× wolniejszy od czasu rzeczywistego, a MT 1,8B ma p95 do 210 s. **Tryb lokalny bez GPU
nie nadaje się do transmisji na żywo** — bez GPU nadawca używa trybu online.

## Tabela 3. Tryb online (Cloudflare Workers AI)

STT `@cf/openai/whisper-large-v3-turbo`; MT `@cf/google/gemma-4-26b-a4b-it` (glosariusz, bez
„myślenia”) i `@cf/meta/m2m100-1.2b` (bez glosariusza, punkt odniesienia). Drugi przebieg
(`results-online2`, 10:42 UTC) — pierwszy przebieg Gemmy miał włączone „myślenie” i p50 MT 6,6–14,5 s.

| Plik | STT p50 / p95 | Gemma MT p50 / p95 | m2m100 MT p50 / p95 |
| --- | --- | --- | --- |
| homily_fr | 1,3 s / 5,4 s | 0,9 s / 33,6 s | 1,0 s / 1,4 s |
| homily_it | 1,2 s / 5,6 s | 0,5 s / 15,6 s | 0,7 s / 7,3 s |
| song_fr_a | 1,0 s / 4,7 s | 0,4 s / 1,4 s | 0,8 s / 1,9 s |
| song_fr_b | 1,9 s / 3,7 s | 0,5 s / 9,7 s | 1,2 s / 13,9 s |
| synthetic-reading_fr | 2,1 s / 3,3 s | 0,9 s / 1,8 s | 1,4 s / 3,8 s |

Czytanie syntetyczne: WER Whispera 0,04; chrF++ Gemma 0,45, m2m100 0,43 (lokalny Hy-MT2: 0,40).
Błędów API: 0 na 35 wypowiedzi na model. p95 MT Workers AI ma pojedyncze piki 10–34 s (kolejka
współdzielonej inferencji) — w transmisji na żywo trzeba je obsłużyć limitem czasu i pominięciem
fragmentu (kolejka z backpressure, ADR-0105 pkt 1).

Workers AI nie ma natywnego polskiego TTS. Próba wywołania `inworld/tts-2` przez Workers AI (bez zapisanego wyniku JSON) zwróciła błąd
wymagający płatnych kredytów „unified billing” — pomiaru TTS online nie ma.

## Jakość — obserwacje z próbek

- Hy-MT2 1,8B dobrze trzyma terminy z glosariusza (np. „Jan Chrzciciel”), ale przy błędach STT
  zmyśla sens (fr. „des râleurs” → „naprawdę durnie”; zdanie z błędnym „iral” → dopowiedzenie).
- m2m100 bez glosariusza myli nazwy własne („pnia Jessego” → „z rodu Gedeusza”).
- Śpiew: wszystkie modele STT radzą sobie słabo (WER 0,5 względem siebie), Whisper dodaje
  halucynacje typu „Sous-titrage Société Radio-Canada” na muzyce. Śpiew powinien być
  pomijany przez VAD/filtr, a nie tłumaczony.

## Krótsze segmenty VAD i tryb jednokrokowy Gemini

Domyślne cięcie wypowiedzi w nadawcy zmieniło się: segment kończy się po 400 ms ciszy (było 600 ms), a twardy limit długości segmentu to 5 s (było 8 s) — krótsze fragmenty skracają oczekiwanie w kolejce, kosztem większej liczby wywołań silnika. Wymuszone cięcie wypada teraz na najcichszej ramce z ostatnich ok. 600 ms, a reszta segmentu przechodzi do następnego (bez nakładania i bez zgubionych próbek), więc limit długości nie urywa zdania w środku głośnej sylaby. Wywołanie Soniox ma twardy limit 8 s na całość (upload → transkrypt, z ponowieniami; każde żądanie dostaje tylko pozostały czas), a sprzątanie nagrań po transkrypcji idzie przez jeden wątek z ograniczoną kolejką, który adapter dokańcza przy zamknięciu (do ok. 2 s), żeby ostatnie nagranie zostało usunięte także u providera; `DELETE` odrzucony, bo zadanie jeszcze działa, jest ponawiany. Gemini może też wykonać transkrypcję i tłumaczenie w jednym żądaniu (`GeminiSpeechTranslator`, odpowiedź JSON z `source_text` i `translated_text`; bez mowy oba pola są puste) zamiast dwóch rund STT + MT. Opóźnienia na prawdziwej mowie z tymi wartościami nie zmierzono jeszcze na prawdziwym urządzeniu.

## Rekomendacja

| Tryb | Zestaw | Dlaczego |
| --- | --- | --- |
| Lokalny (GPU ≥ 6 GB VRAM, Vulkan/Metal) | Nemotron 3.5 ASR Q8_0 → Hy-MT2 1,8B Q8_0 + glosariusz → Chatterbox Multilingual Q8_0 | e2e p50 3,3–3,8 s na mowie, ok. 4,4 GB VRAM, te same pliki GGUF i serwery na Windows / Linux / macOS |
| Lokalny bez GPU | — (użyj trybu online) | TTS RTF 10–16 |
| Online (docelowo) | Soniox STT+MT → Inworld TTS-2 (polski głos) | wg issue najtańszy i najszybszy; **niezmierzony — brak kluczy** |
| Online (tymczasowo) | Workers AI Whisper large v3 turbo + Gemma 4 26B (bez „myślenia”) + lokalny Chatterbox na GPU | zmierzony, istniejący token; wymaga GPU na TTS |

## Do zrobienia (wymaga właściciela)

1. **Klucze Soniox, Inworld, OpenRouter** — `online.mjs` obsługuje OpenRouter (`OPENROUTER_API_KEY`);
   Soniox i Inworld trzeba dopisać po otrzymaniu kluczy. Do tego czasu rekomendacja online jest warunkowa.
2. **Ocena człowieka 1–5** tłumaczeń i naturalności TTS (próbki w `local-*-samples.json` i plikach
   WAV poza repo) oraz ręczna transkrypcja referencyjna 5-minutowego fragmentu.
3. Pomiar na laptopie bez GPU innym niż ten oraz na Macu (Metal).
4. Koszt online za godzinę — po pomiarze z kluczami; szacunki z issue (ok. 1–1,5 USD/h dla
   Soniox + Inworld) są niezweryfikowane.

## Tryb lokalny: jakość i opóźnienie (2026-12-25)

Dotyczy toru z [ADR-0130](../adr/0130-lokalny-tor-trzech-modeli-z-filtrem.md) (issues #672, #866). To pomiary i propozycje. Wdrożone jest tylko dopisywanie dalszego ciągu ([ADR-0133](../adr/0133-dopisywanie-dalszego-ciagu-zdania.md)), reszta to propozycje.

### Dlaczego tłumaczenie psuje się poza strojonym fragmentem

Model dostaje każdy fragment osobno. Gdy ksiądz zrobi pauzę w środku zdania, druga połowa traci podmiot i przypadek.
Słowniczek tego nie naprawi, bo zna tylko dopisane zwroty, a część z nich pochodzi z błędów jednego fragmentu mszy.

Sprawdziliśmy trzy pomysły na 93 wypowiedziach, których wcześniej nie używaliśmy do strojenia (5 min kazania i 5 min modlitwy eucharystycznej).
Dźwięk szedł do Whispera bez filtra szumu. Ocenę robił agent, czytając wyniki, więc przed wdrożeniem potrzebny jest odsłuch.

| Pomysł | Źródło | Wynik u nas |
| --- | --- | --- |
| Dopisywanie dalszego ciągu | [Koshkin i in. 2024](https://arxiv.org/abs/2406.13476) | Pomaga. Prawie nie wydłuża tłumaczenia: 0,24 zamiast 0,22 s (kazanie), 0,55 zamiast 0,43 s (modlitwa). |
| Poprzednie zdania jako „informacje o tle” | [karta Hy-MT2](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF) | Szkodzi. W 74 z 93 przypadków model tłumaczył samo tło. Zgodne z ADR-0130. |
| Podpowiedź słów kościelnych dla Whispera | [Whisper i rzadkie słowa](https://arxiv.org/abs/2502.11572) | Raz poprawia, raz zmyśla („Et dans le lycée, Dieu nous révèle…”). Nie wdrażać. |

**Dopisywanie dalszego ciągu** działa tak: model dostaje poprzedni i nowy fragment razem, a to, co już powiedzieliśmy po polsku, jako początek swojej odpowiedzi. Dopisuje więc tylko resztę zdania.

| Francuski fragment | Dziś | Z dopisywaniem |
| --- | --- | --- |
| ceux qui vivent dans la rue | Ci, którzy mieszkają na ulicach | tych, którzy mieszkają na ulicach |
| du pain et du vin ? | Czy to chleb i wino? | chleba i wina? |
| se donnera à nous | Będzie się nam dostarczać. | i odda się nam. |
| le sang de l'Alliance nouvelle et éternelle | krwi nowej i wiecznej Allii | krwi nowego i wiecznego Przymierza |
| pour la multitude en rémission des péchés | Dla wielu ludzi, którzy zostali odpuszczeni z grzechów. | za wielką rzeszę ludzi, dla odpuszczenia ich grzechów. |

Metoda ma też wady. Bywa gorzej („ten mistycyzm” zamiast „tajemniczym wydarzeniu”), a błąd w jednym fragmencie potrafi przejść na następny („samych.”, potem „siebie, ceny”).
Dlatego cofamy się najwyżej o dwa fragmenty i tylko w obrębie jednego zdania.

Potem sprawdziliśmy gotowy kod na dwóch pięciominutowych fragmentach (czytanie od 27:00 i kazanie od 33:00). Tłumaczenie trwało średnio 0,23–0,24 s zamiast 0,19–0,21 s i żadne zdanie nie zginęło.
Próba ujawniła błąd: po „przyszedł do nas” model dopisał „zego spotkania”, czyli końcówkę słowa „naszego”. Teraz taki wynik odrzucamy.
Właściciel porównał nagrania 2,5 min kazania i uznał wersję z dopisywaniem za zdecydowanie lepszą.

### Czego to nie naprawi

- **Źle usłyszane słowa.** „Il prit le pain” raz wyszło jako „gris”, a w tej próbie, bez filtra szumu, poprawnie. Trzeba sprawdzić, czy filtr DPDFNet nie psuje pojedynczych słów. „Affermis ton Église” (umocnij) słyszymy jako „a fermé” (zamknij).
- **Stałe teksty mszy.** Modlitwa eucharystyczna ma zatwierdzony polski przekład. Rozpoznanie takiego zdania i podanie gotowego tekstu dałoby lepszy wynik niż jakikolwiek model.
  Trzeba najpierw sprawdzić prawa do tekstu mszału i opisać to w ADR. To nasz pomysł, nie znaleźliśmy badań dla francuskiej liturgii.

Sprawdziliśmy też opis modelu [Hy-MT2 StreamRevise](https://huggingface.co/febilly/Hy-MT2-1.8B-StreamRevise-GGUF), wersji do napisów na żywo. Uczono go tylko na chińskim, angielskim i japońskim, a do tego poprawia wyświetlony tekst. Wypowiedzianego zdania nie da się cofnąć.

### Z czego składa się opóźnienie

Pomiar: 41 min mszy, 237 wypowiedzi, liczone od początku francuskiej wypowiedzi do początku polskiej.

| Część | Średnio |
| --- | --- |
| Ksiądz mówi fragment | 3,8 s |
| Czekanie na ciszę, która kończy fragment | 0,7 s |
| Rozpoznanie mowy | 0,3 s |
| Tłumaczenie | 0,2 s |
| Synteza głosu | 0,9 s |
| Czekanie, aż skończy się poprzednie polskie zdanie | 0,4 s |
| **Razem w aplikacji nadawcy** | **ok. 6,2 s** |
| Zapas odtwarzacza w Chromium | ok. 8,5 s |
| Sieć | nie mierzono |

Szybsze modele niewiele zmienią, bo zajmują razem 1,4 s. Liczy się zapas odtwarzacza i długość fragmentów.

Sieć dokłada sam czas przesłania, zwykle ułamek sekundy (szacunek, nie pomiar). Jej wahania pokrywa zapas odtwarzacza, więc nie wolno go skrócić do zera.

### Jak skrócić opóźnienie

| Krok | Zysk | Stan i ryzyko |
| --- | --- | --- |
| 1. Odtwarzacz lekko przyspiesza po starcie, aż zapas spadnie do 3–4 s (#866) | ok. 4–5 s | Próba przy szybkości 1,25: z 8,7 do 4,0 s w 20 s, jedno krótkie zatrzymanie. Najmniejsza zmiana. iPhone niezmierzony. |
| 2. Krótsze fragmenty (próg krótkiej mowy 2,5 zamiast 4 s) | 0,9–1,4 s (pomiar) | Wdrożone, opis niżej. |
| 3. Własny odtwarzacz, np. [icecast-metadata-player](https://github.com/eshaz/icecast-metadata-js) (domyślnie 1 s zapasu) | do ok. 7 s zamiast kroku 1 | Nowa zależność. Trzeba sprawdzić iPhone'a i dźwięk przy zgaszonym ekranie. |
| 4. WebRTC zamiast Icecasta ([Cloudflare](https://blog.cloudflare.com/webrtc-whip-whep-cloudflare-stream) podaje poniżej 1 s) | do ok. 8 s zamiast kroku 1 | Nowy serwer i koszt. Odrzucone w ADR-0105, więc wymaga nowego ADR. |

Realny cel bez zmiany serwera to **ok. 9–10 s zamiast 15 s** (kroki 1 i 2). Poniżej ok. 5 s w samej aplikacji nadawcy nie zejdziemy bez pogorszenia jakości: polskie zdanie wymaga usłyszenia choć części francuskiego.

### Krótsze fragmenty: pomiar

Krótki fragment czeka na 1 s ciszy, dłuższy kończy się już po 0,3 s. Zmienialiśmy próg, od którego fragment jest „dłuższy”.
Każda próba trwała 5 minut, z całym torem na karcie graficznej. Czas liczymy od początku francuskiego fragmentu do początku polskiego głosu, bez odtwarzacza, a dłuższe fragmenty ważą więcej.
Początek mowy wyznaczamy z długości fragmentu, z błędem do ok. 0,2 s średnio.
Kolejkę głosu z przyspieszaniem (ADR-0132) odtworzyliśmy obliczeniem z czasów modeli.

| Próg krótkiej mowy | Najdłuższy fragment | Czytanie od 27:00 | Kazanie od 33:00 |
| --- | --- | --- | --- |
| 4 s (dotąd) | 9 s | 6,6 s | 7,1 s |
| 3 s | 9 s | 6,0 s | 6,1 s |
| **2,5 s (wybrane)** | 9 s | **5,7 s** | **5,7 s** |
| 2 s | 6 s | 4,9 s | 5,2 s |

W żadnej próbie nie było błędu ani zgubionego zdania. Tłumaczenia porównał agent, czytając wyniki, więc potrzebny jest jeszcze odsłuch.

- **2,5 s:** część zdań wychodzi lepiej („dla którego nie znaleziono żadnego miejsca”), część gorzej. Samotne słowo bywa źle usłyszane: „dignes” jako „dînia”, a „Ten, którego prorok Izajasz określał” wyszło jako „tym, który był prorokiem Izajaszem”.
- **2 s i najwyżej 6 s:** odrzucone. Zdania są pocięte zbyt drobno, a Whisper częściej dopisuje fałszywe pytajniki.
- **Cisza malejąca płynnie z długością mowy:** odrzucona. Przy tym samym skróceniu daje tyle samo krótkich fragmentów co zwykły próg.

### Źle usłyszane słowa: pomiar

Te same fragmenty mowy podaliśmy Whisperowi na kilka sposobów i porównaliśmy z napisami, poprawionymi ręcznie.
Liczba to błędne słowa na ok. 2200: kazanie i Ewangelia (27:00–38:00), pierwsze czytanie, modlitwa eucharystyczna i podziękowania.
Część błędów jest wspólna dla wszystkich sposobów: różnice pisowni i odpowiedzi śpiewane przez wiernych.

| Sposób | Błędne słowa | Czas na fragment |
| --- | --- | --- |
| Sam fragment (dotąd) | 130 | 0,2 s |
| **Razem z dźwiękiem poprzedniego (ADR-0136)** | **117** | 0,3 s |
| Whisper large-v3, sam fragment | 145 | 0,5 s |
| Whisper large-v3 razem z poprzednim | 128 | 0,7 s |

Na samym kazaniu i Ewangelii sprawdziliśmy też: dźwięk bez filtra (37 błędów wobec 36), dokładniejsze szukanie (39), poprzedni tekst jako podpowiedź (38). Żaden nie pomógł.

Po zmianie dobrze wychodzą m.in. „dignes”, „dans la salle commune”, „cet enfant” i „l'autel majeur”. Gorzej wychodzi kilka, np. „elle devait” jako „elles devaient”.

W próbach na żywo (27:00 i 33:00, po 5 minut) nie zginęło żadne zdanie. Czas do polskiego głosu wzrósł o 0,1–0,2 s.

### Stałe części mszy: próba

Sprawdzone 2026-12-26 na rozpoznanym tekście z prób na żywo (ADR-0137).

| Fragment mszy | Wypowiedzi z tekstem oficjalnym |
| --- | --- |
| Pozdrowienie i spowiedź powszechna (od 8:00) | 8 |
| Modlitwa eucharystyczna, znak pokoju i komunia (od 54:30) | 14 |
| Ewangelia (od 27:00) | 2 |
| Kazanie, w tym fragment od 33:00 | 0, czyli bez fałszywych dopasowań |

Modlitwy, które kapłan mówi sam (np. „Wybaw nas, Panie”), nadal tłumaczy model i wychodzą słabiej. Ich tekstów nie ma w tabeli ze względu na prawa autorskie.

### Filtr szumu z domieszką oryginału: pomiar

Sprawdzone 2026-12-26 (ADR-0138). Do czystego nagrania mszy (2 minuty czytania i 2 minuty Ewangelii) dodaliśmy sztuczne zakłócenia. Liczba to słowa błędne, zgubione i dopisane przez Whispera na 418.

| Otoczenie | Bez filtra | Sam filtr (dotąd) | Filtr z domieszką |
| --- | --- | --- | --- |
| Czysty dźwięk | 13 | 14 | **13** |
| Wiatr lekki / średni / silny | 15 / 36 / 131 | 18 / 54 / 191 | **14 / 36 / 85** |
| Tłum średni / silny | 63 / 255 | 208 / 399 | **60** / 284 |
| Trzaski lekkie / średnie / mocne z przesterowaniem | 16 / 43 / 169 | 12 / 57 / 183 | 23 / **32 / 142** |
| Organy średnie / głośne | 24 / 54 | 19 / 62 | 21 / **49** |
| Pogłos silny | 44 | 38 | **36** |
| **Razem** | **863** | **1255** | **795** |

- „Lekki” to szum 15 dB ciszej od mowy, „średni” 5 dB, „silny” tak głośny jak mowa. Średnie trzaski to 10 na sekundę, mocne 25 na sekundę, w obu przypadkach z ucinaniem szczytów i pasmem taniego mikrofonu.
- Wszystkie trzy wersje mają ten sam podział na wypowiedzi, wyznaczony po filtrze.
- Gorszy wynik przy lekkich trzaskach to jedno zdanie, za które Whisper oddał „...”.
- Nagły wiatr po minucie ciszy: 18 błędów w obu fragmentach, wobec 13 na czystym dźwięku. Podział na wypowiedzi się nie rozjechał.
- Same organy i śpiew (dwa razy po 2 minuty): sam filtr nie przepuścił żadnej wypowiedzi. Domieszka nie zmienia tego, bo mowę wykrywa dźwięk po samym filtrze.
- Udział oryginału od 20% do 50% daje podobne wyniki. Przy 10% i 100% jest wyraźnie gorzej w silnym wietrze.

### Próba generalna: 45 minut całego toru

Sprawdzone 2026-12-26 na komputerze z tabeli „Sprzęt”, wszystkie silniki na karcie. Nagranie mszy od 17:30 szło w tempie mówienia przez filtr, rozpoznanie, tłumaczenie i głos do publicznego adresu tunelu. Dwa programy słuchały przez całą próbę: jeden na tym samym komputerze, drugi przez internet. Do dźwięku dodaliśmy trzaski (minuty 6–14), średni wiatr (18–26) i lekki szum tłumu (34–42).

| Co | Wynik |
| --- | --- |
| Wypowiedzi rozpoznane, przetłumaczone i wymówione | 295 z 295 |
| Zgubione wypowiedzi, błędy, restarty silników | 0 |
| Od słowa do głosu | mediana 6,1 s, 95% poniżej 8,4 s, najwięcej 10,9 s |
| Pierwsze 5 minut / ostatnie 6 minut | mediana 6,3 s / 6,4 s |
| Czekanie w kolejce głosu | mediana 0 s, najwięcej 4,1 s |
| Rozpoznanie / tłumaczenie / głos (mediana) | 0,37 / 0,17 / 0,73 s |
| Przerwy w dźwięku u słuchacza | 0 lokalnie, 0 przez internet |

- Opóźnienie nie narasta. Zaległość rzadko się tworzyła, więc nadrabianie szybszym mówieniem prawie nie było potrzebne i ta próba go nie sprawdza.
- „Od słowa do głosu” i kolejkę głosu policzyliśmy z czasów kolejnych kroków, tak jak w poprzednich pomiarach. Nie mierzyliśmy ich na wyjściu.
- Poza 295 wypowiedziami rozpoznanie raz oddało samo „...” (początek śpiewanego Credo). Program słusznie to pominął.
- Darmowy tunel oddaje pierwszy dźwięk dopiero po ok. 12 s, więc słuchacz przez internet ma ok. 18 s opóźnienia zamiast ok. 6 s (#878). Brak przerw policzyliśmy z czasu nadejścia danych, przy zapasie odtwarzacza 1–8 s.
- Kazanie i modlitwa wiernych są w większości zrozumiałe. Czytania i Ewangelia mają zdania o zmienionym sensie (#882).
- Słowa konsekracji nad chlebem zostały źle usłyszane i program nie użył całego oficjalnego tekstu (#884). Pierwsze zdanie nad kielichem miało dobry sens, ale powiedział je model, a dalsze zdania były oficjalne. Poprawka: ADR-0141. Te same rozpoznane teksty dają po niej oba zdania oficjalne.
- Śpiewane po łacinie Credo dało ciszę i jedno wymyślone zdanie.

Czego próba nie sprawdza: prawdziwego mikrofonu i miksera, telefonu słuchacza, sieci komórkowej i wielu słuchaczy naraz.

### Większy tłumacz: ta sama próba, 45 minut

Sprawdzone 2026-12-26 na tym samym nagraniu i komputerze, z `Hy-MT3-7B-IQ2` zamiast Hy-MT2 1,8B ([ADR-0142](../adr/0142-wiekszy-tlumacz-na-karcie.md)). Tym razem bez publicznego tunelu i słuchaczy.

| Co | Hy-MT2 1,8B | Hy-MT3 7B IQ2 |
| --- | --- | --- |
| Wypowiedzi rozpoznane, przetłumaczone i wymówione | 295 z 295 | 295 z 295 |
| Zgubione wypowiedzi, błędy, restarty silników | 0 | 0 |
| Od słowa do głosu: mediana / 95% / najwięcej | 6,1 / 8,4 / 10,9 s | 6,2 / 8,7 / 11,3 s |
| Tłumaczenie: mediana / 95% | 0,17 / 0,30 s | 0,34 / 0,63 s |
| Najwięcej zajętej pamięci karty (razem z systemem) | – | 7712 z 8192 MB |

- Opóźnienie nie narasta: mediana 6,9 s w pierwszych i 6,8 s w ostatnich pięciu minutach.
- Zajęta pamięć rosła z 7,2 do 7,7 GB. Przed uruchomieniem silników system zajmował 625 MB.
- Oba zdania ustanowienia padły w oficjalnym brzmieniu.
- Oba modele mówiły „Wykład z Księgi…” zamiast „Czytanie z Księgi…”, więc zapowiedzi czytań są teraz w słowniczku.

### Kolejność prac

1. Dopisywanie dalszego ciągu: gotowe, zaakceptowane po odsłuchu kazania.
2. Odtwarzacz z mniejszym zapasem (#866), z pomiarem na iPhonie i Androidzie przez sieć komórkową.
3. Krótsze fragmenty: gotowe, zaakceptowane po odsłuchu.
4. Decyzja właściciela o gotowych przekładach stałych tekstów mszy.
