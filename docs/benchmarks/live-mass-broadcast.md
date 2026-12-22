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
