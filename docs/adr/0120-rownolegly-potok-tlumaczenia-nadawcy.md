# ADR-0120: Równoległy potok tłumaczenia nadawcy

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** agent, do akceptacji w PR
- **Zmienia:** [ADR-0110](0110-providerzy-google-cloud-i-gemini-api.md) w części „`Pipeline` bez zmian, każdy adapter to `Stt`, `Translator` albo `Tts`” oraz [ADR-0105](0105-transmisja-tlumaczenia-mszy.md) w części „VAD portowany 1:1”; reszta obu ADR-ów obowiązuje
- **Dotyczy:** `apps/broadcaster`, issues #669, #674, #661

## Kontekst

Potok nadawcy rozpoznaje, tłumaczy i czyta zdania po kolei w jednym wątku. Kolejne zdanie czeka, aż poprzednie
zostanie przeczytane, a cel z #669 to 5–8 s opóźnienia.

## Decyzja

1. **`ParallelPipeline`** działa obok synchronicznego `Pipeline`, który zostaje wzorcem zachowania. Rozpoznawanie,
   tłumaczenie i synteza mają osobne wątki, a wysyłka czwarty, żeby cisza podtrzymująca strumień płynęła zawsze,
   także przed pierwszym zdaniem i podczas pracy silnika.
2. **Kolejki są ograniczone** i przy przeciążeniu tracą najstarsze zdanie. Kolejność zdań jest zachowana.
3. **Pauza** wycofuje też zdania będące w obróbce. Po jej włączeniu nic już nie jest czytane.
4. **Awaria silnika** kończy potok jawnym błędem, a nie ciszą bez wyjaśnienia.
5. **Kontekst.** `Translator` dostaje najwyżej 2 poprzednie zdania źródłowe. Tekst rozpoznany z mowy trafia tylko do
   wiadomości użytkownika, nigdy do instrukcji systemowej.
6. **Tłumaczenie w jednym kroku.** Opcjonalny `SpeechTranslator` zamienia dźwięk od razu na tekst docelowy
   (Gemini) i zastępuje parę `Stt` + `Translator`.
7. **VAD:** koniec zdania po 400 ms ciszy, segment najwyżej 5 s, wymuszone cięcie w najcichszym miejscu.

## Konsekwencje

### Pozytywne

- Kolejne zdanie jest rozpoznawane, gdy poprzednie jest jeszcze czytane.
- Silniki i adaptery działają w obu potokach bez zmian.

### Negatywne / koszty

- Kod wielowątkowy trudniej testować; testy synchronizują się barierami, nie czasem.
- Krótsze segmenty mogą ciąć długie zdania w środku i pogorszyć tłumaczenie.
- Osiągnięcie 5–8 s nie jest zmierzone. Pomiar na prawdziwej mowie należy do #661.

### Neutralne

- Aplikacja nadawcy zacznie używać tego potoku dopiero w #661.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Przebudowa `Pipeline` na asynchroniczny | Zniknąłby prosty wzorzec do porównań, a `tokio` to nowa zależność. |
| Tylko szybsze silniki | Nie usuwają czekania na odczytanie poprzedniego zdania. |

## Powiązane

- Issues: #669, #674, #661, #583
- Benchmark: [`docs/benchmarks/live-mass-broadcast.md`](../benchmarks/live-mass-broadcast.md)
