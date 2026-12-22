# ADR-0122: Modele Gemini w presecie nadawcy

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** właściciel (wybór modeli STT i TTS, komentarz w #667 z 2026-12-21), agent (model MT i kształt żądań, do akceptacji w PR)
- **Zmienia:** [ADR-0110](0110-providerzy-google-cloud-i-gemini-api.md) w częściach o domyślnych modelach i żądaniach `GeminiStt`, `GeminiTranslator` i `GeminiTts`; reszta ADR-0110 obowiązuje
- **Dotyczy:** `apps/broadcaster`, `apps/broadcaster-desktop`, issues #667, #661, #671

## Kontekst

Preset „Gemini - wszystko jednym kluczem” jest domyślnym wyborem w aplikacji nadawcy. Według pomiaru właściciela
z 2026-12-21 model `gemini-2.5-flash` zwraca nowym kontom `404`, więc preset nie zadziała nikomu, kto dziś założy klucz.
Modele `gemini-2.5-*-tts` mają zostać wyłączone 30.01.2027.

Nowe modele mają inne żądania. Modele TTS 3.8 czytają pole `text` dosłownie, więc dotychczasowe polecenie
„Read the following text aloud…” zostałoby odczytane wiernym na głos.

## Decyzja

| Etap | Model domyślny | Żądanie |
| --- | --- | --- |
| STT | `gemini-transcribe-1` | samo audio, bez polecenia tekstowego; język w `generationConfig.audioTranscriptionConfig.languageCodes` (BCP-47) |
| MT | `gemini-3.5-flash-lite` | prompt jak dotąd oraz `thinkingConfig.thinkingLevel: "minimal"` |
| STT + MT w jednym kroku | `gemini-3.5-flash-lite` | jak dotąd oraz `thinkingLevel: "minimal"` |
| TTS | `gemini-3.8-flash-lite-tts` | w `text` wyłącznie tekst do odczytania; głos w `speechConfig.voiceConfig.voice` |

1. Odpowiedź STT może mieć kilka części. Składamy wszystkie, rozdzielając je spacją.
2. Odpowiedź TTS bez strumienia to WAV 24 kHz. Dekoder nadal przyjmuje też surowe PCM.
3. Zmienne `GEMINI_*_MODEL` działają bez zmian. Kto ustawi w nich starszy model TTS, dostanie odczyt bez polecenia
   dotyczącego języka.
4. Docelowo TTS działa przez `streamGenerateContent`, a pierwszy dźwięk trafia do nadawania od razu. Wymaga to
   zmiany kontraktu `Tts` i wyjścia potoku, więc wchodzi razem ze spięciem toru audio w #661.
5. Strumieniowe STT (`gemini-transcribe-live-1`) ma osobny ADR w #671. `gemini-transcribe-1` zostaje wtedy trybem zapasowym.

## Konsekwencje

### Pozytywne

- Preset działa na nowych kontach.
- Minimalne myślenie skraca tłumaczenie. Właściciel zmierzył 18,6 s na zdanie dla `gemini-3.5-flash` z ustawieniem domyślnym.

### Negatywne / koszty

- Jakość `gemini-3.5-flash-lite` na tekstach liturgicznych nie jest zmierzona. Pomiar należy do #674.
- Koszt według właściciela to około 0,7 USD za godzinę mszy na jeden język.

### Neutralne

- Lista 30 głosów w aplikacji pozostaje ta sama.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić `gemini-2.5-*` | `404` na nowych kontach i zapowiedziane wyłączenie TTS. |
| `gemini-3.5-flash` w MT | Za wolny z domyślnym myśleniem według pomiaru właściciela. |
| `gemini-3.8-flash-tts` | Droższy o połowę i wolniejszy przy niewiele lepszej ocenie jakości (pomiar właściciela). |

## Powiązane

- Issues: #667, #661, #671, #674
- Dokumentacja: [transkrypcja](https://ai.google.dev/gemini-api/docs/generate-content/transcribe),
  [synteza mowy](https://ai.google.dev/gemini-api/docs/generate-content/speech-generation),
  [poziomy myślenia](https://ai.google.dev/gemini-api/docs/generate-content/thinking),
  [wycofywane modele](https://ai.google.dev/gemini-api/docs/deprecations)
