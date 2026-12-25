# ADR-0131: Dźwięk 24 kHz do słuchacza

- **Status:** Proponowany
- **Data:** 2026-12-25
- **Decydenci:** właściciel (zgoda na zmianę), agent (sposób wdrożenia, do akceptacji w PR)
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issue #672
- **Zmienia:** częstotliwość wyjścia z [ADR-0110](0110-providerzy-google-cloud-i-gemini-api.md), [ADR-0116](0116-lokalne-silniki-stt-mt-tts-nadawcy.md) i [ADR-0124](0124-tlumaczenie-mowa-na-mowe-gemini.md)

## Kontekst

Chatterbox, Gemini i GPT-Realtime zwracają głos 24 kHz. Nadawca obniżał go do 16 kHz, bo tyle potrzebuje rozpoznawanie mowy, i w tej postaci kodował MP3.
Pasmo głosu kończyło się przy ok. 7 kHz, więc głoski „s”, „ś” i „sz” brzmiały głucho. Właściciel zauważył to przy odsłuchu.

## Decyzja

1. Dźwięk dla słuchacza ma wszędzie 24 kHz mono: silniki głosu, bufory wyjścia i MP3. Jedna stała `OUTPUT_SAMPLE_RATE` w `sink.rs`.
2. Wejście do filtra szumu, podziału na wypowiedzi i rozpoznawania mowy zostaje przy 16 kHz.
3. W trybie głosu tłumacza mikrofon jest od razu nagrywany w 24 kHz, bo ten dźwięk idzie wprost do słuchacza.
4. MP3 zostaje przy 64 kb/s.

## Konsekwencje

### Pozytywne

- Pasmo głosu sięga ok. 11 kHz, a głos lokalny nie jest już przeliczany po drodze.
- Ilość danych u słuchacza się nie zmienia.

### Negatywne / koszty

- W kodzie są dwie częstotliwości: wejścia i wyjścia. Pomylenie ich zmienia tempo i wysokość głosu, dlatego pilnują tego testy długości dźwięku.

### Neutralne

- Test mikrofonu w ustawieniach zostaje przy 16 kHz.

## Pomiar

Próba 5 minut mszy z modelami lokalnymi (RTX 3070 Ti 8 GB): 52 wypowiedzi, 0 zgubionych, 0 błędów. Mediany: rozpoznanie 0,38 s,
tłumaczenie 0,19 s, głos 0,73 s, czyli podobnie jak przed zmianą. Poziom dźwięku powyżej 9 kHz wzrósł z −61 dB do −53 dB.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić 16 kHz | Głos jest wyraźnie stłumiony. |
| 48 kHz | Modele i tak dają 24 kHz, więc nic nie zyskujemy. |
| 24 kHz także na wejściu | Filtr i Whisper przyjmują 16 kHz. |

## Powiązane

- [ADR-0130](0130-lokalny-tor-trzech-modeli-z-filtrem.md), issue #672
