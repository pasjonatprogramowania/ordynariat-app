# ADR-0127: Strumieniowa synteza mowy Gemini

- **Status:** Zatwierdzony
- **Data:** 2026-12-24
- **Decydenci:** właściciel (kierunek: ADR-0122 pkt 4 i #851), agent (kształt kontraktu, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, [ADR-0121](0121-rownolegly-potok-tlumaczenia-nadawcy.md), [ADR-0122](0122-modele-gemini-w-presecie-nadawcy.md), issue #851

## Kontekst

Dziś zdanie jest syntezowane w całości, zanim cokolwiek trafi do nadawania. Właściciel zmierzył 3,1-3,4 s na zdanie,
a przy odbiorze strumieniem 0,72 s do pierwszego dźwięku. ADR-0122 (pkt 4) zapowiada tę zmianę, ale wymaga ona
nowego kontraktu `Tts` i zmiany wyjścia potoku równoległego.

Według dokumentacji Google `streamGenerateContent` zwraca domyślnie surowe PCM bez nagłówka: `audio/l16`, 24 kHz, mono,
16 bitów ze znakiem, little-endian. Nagłówek WAV ma tylko odpowiedź bez strumienia.

## Decyzja

Przyjmujemy strumieniową syntezę mowy jako opcjonalną metodę kontraktu `Tts`.

1. `Tts::synthesize_streaming` oddaje kolejne fragmenty do odbiorcy, a odbiorca może przerwać syntezę. Domyślna wersja
   woła `synthesize` i oddaje jeden fragment, więc pozostali dostawcy nie zmieniają kodu.
2. `GeminiTts` używa wyłącznie `streamGenerateContent?alt=sse`. Klucz idzie tylko w nagłówku `x-goog-api-key`.
   Resampler działa przez całe zdanie. Odpowiedź ma limit 10 MiB, a limity czasu zostają bez zmian.
3. Ponawiamy tylko odpowiedzi 429 i 5xx, czyli zanim powstanie dźwięk. Błąd w trakcie strumienia kończy zdanie:
   nadany dźwięk zostaje, zdanie liczy się jako nieudane, a potok przechodzi do następnego. Tak samo traktujemy
   `finishReason` inny niż `STOP`, bo oznacza zdanie ucięte przez model.
4. Elementem kolejki wyjścia jest zdanie, a nie fragment. Przepełnienie odrzuca więc całe zdania, a fragmenty dwóch
   zdań nie mogą się przeplatać.
5. Przed początkiem zdania wyjście zbiera 200 ms dźwięku (albo całe zdanie, jeśli jest krótsze), żeby drobna przerwa
   w sieci nie rozcięła słowa. Cały dźwięk, także początek następnego zdania, czeka na miejsce
   w buforze pacera, zamiast wypychać z niego niezagraną mowę. Gotowe zdanie czeka na odtworzenie
   najwyżej 15 s; dłużej czekające wypada w całości i z licznikiem pominięć. Limit liczby zdań odrzuciliśmy, bo gubił
   krótkie zdania, które po awarii strumienia wracają naraz.
6. Każde zdanie kończy się jednym krokiem. Wyjątkiem jest zdanie odrzucone przez zator: zostaje po nim tylko licznik. `Step::Sent` przychodzi po ostatnim fragmencie i ma pełną liczbę próbek.
   `latency` i `tts_time` mierzą czas do pierwszego dźwięku.

## Konsekwencje

### Pozytywne

- Słuchacz słyszy początek zdania, zanim synteza się skończy.
- Pauza i zatrzymanie odrzucają resztę zdania.

### Negatywne / koszty

- Po błędzie w połowie strumienia słuchacz słyszy urwane zdanie. Powtórzenie go od początku byłoby gorsze.
- Tekst zdania w podglądzie pojawia się po zakończeniu syntezy, czyli później niż jego pierwszy dźwięk.
- Pauza nie przerywa odczytu z sieci, który już czeka. Dźwięk milknie od razu, ale wątek syntezy zwalnia się przy
  następnym fragmencie albo po limicie czasu.
- Przy stałym zatorze opóźnienie może przekroczyć 10 s bufora pacera o najwyżej 15 s czekania
  (razem ok. 25 s od pierwszego fragmentu dźwięku do początku odtwarzania, bez czasu zablokowanego wyjścia). Dalszy zator kosztuje całe zdania, a nie rosnące opóźnienie.
- Licznik „Pominięte porcje” rośnie o jeden za całe odrzucone zdanie, więc nie mówi, ile sekund mowy przepadło.
- Opóźnienie w podglądzie liczy się do oddania dźwięku pacerowi, więc nie obejmuje czekania w jego buforze (do 10 s).
- Dokumentacja nie potwierdza strumienia dla każdego starszego modelu, który można wpisać w `GEMINI_TTS_MODEL`.

### Neutralne

- Sekwencyjny `Pipeline` nadal dostaje całe zdanie przez `synthesize`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobny element kolejki na każdy fragment | Odrzucanie najstarszych wycinałoby środek zdania. |
| `Step::Sent` przy pierwszym fragmencie | Błąd w połowie dawałby dwa wyniki jednego zdania i zerowałby licznik kolejnych awarii silnika. |
| Osobny interfejs strumieniowego TTS | Druga ścieżka w potoku i w konfiguracji dostawców bez dodatkowej korzyści. |

## Powiązane

- Issues: #851, #667, #671
- Dokumentacja: [synteza mowy Gemini](https://ai.google.dev/gemini-api/docs/generate-content/speech-generation)
  (przekierowuje do [aistudio.google.com](https://aistudio.google.com/docs/speech-generation?generate-content=true), odczyt 2026-12-24)
