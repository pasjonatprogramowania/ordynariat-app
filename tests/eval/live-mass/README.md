# Benchmark transmisji mszy

Skrypty i testy benchmarku STT/MT/TTS dla transmisji mszy (ADR-0105, issue #596).
Wyniki trafiają do raportu [`docs/benchmarks/live-mass-broadcast.md`](../../../docs/benchmarks/live-mass-broadcast.md).

Nagrania, modele GGUF i surowe wyniki leżą **poza repo** — w repo są tylko skrypty, teksty
referencyjne (`data/*.txt`), manifest nagrań (`data/references.json`, ze slotami `audioSha256`)
oraz progi regresji (`thresholds.json`).

## Jedna komenda (tryb lokalny + raport)

```bash
BENCH_BIN=… BENCH_MODELS=… BENCH_AUDIO=… BENCH_OUT=… npm run bench:live-mass
```

Skrypt `npm run bench:live-mass` uruchamia `local.mjs` (domyślnie profil `gpu`), potem
`report.mjs` (aktualizuje tabelę w raporcie między `<!-- bench:start -->` i
`<!-- bench:end -->`), a na końcu `check-thresholds.mjs` (raport przed kontrolą — tabela
aktualizuje się także przy czerwonym wyniku). Profil CPU: `BENCH_PROFILE=cpu npm run bench:live-mass`
(PowerShell: `$env:BENCH_PROFILE='cpu'; npm run bench:live-mass`).

Zmienne:

| Zmienna        | Znaczenie                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `BENCH_BIN`    | katalog z `crispasr-*`, `llama-vulkan/llama-server.exe`, `codec-vulkan/tts-server.exe`                               |
| `BENCH_MODELS` | katalog z plikami Q8_0 (`nemotron-q8_0.gguf`, `hymt2-1.8b-q8_0.gguf`, `chatterbox-mtl-q8_0.gguf`, `codec-q8_0.gguf`) |
| `BENCH_AUDIO`  | katalog nagrań `*.16k.wav` (16 kHz mono PCM16, nazwa `<opis>_<język>.16k.wav`)                                       |
| `BENCH_OUT`    | katalog wyników: `local-<profil>.json`, `local-<profil>-samples.json`, `reference-*.txt`                             |
| `BENCH_SCORES` | oceny człowieka 1–5 (CSV lub JSON); domyślnie `scores.csv` w tym katalogu, jeśli istnieje                            |
| `REPORT_PATH`  | ścieżka raportu markdown do aktualizacji (domyślnie raport w docs)                                                   |

Pobrane modele GGUF na maszynie właściciela: `C:/Users/pawel/Desktop/Strona ordynariat/infra/models/data/<repo>/<plik>`
(np. `cstr/nemotron-3.5-asr-streaming-0.6b-GGUF/nemotron-3.5-asr-streaming-0.6b-q8_0.gguf`) —
skopiuj lub podlinkuj do `BENCH_MODELS` pod nazwami wyżej. Nie commituj modeli ani nagrań.

Tryb online: `BENCH_AUDIO=… BENCH_OUT=… node tests/eval/live-mass/online.mjs` (wymaga kluczy
Cloudflare / opcjonalnie OpenRouter; Soniox i Inworld po otrzymaniu kluczy).

## Progi regresji

```bash
BENCH_OUT=… node tests/eval/live-mass/check-thresholds.mjs
```

Kod wyjścia `1` oznacza przekroczenie progu z `thresholds.json` (profile `local-gpu`,
`local-cpu`, `online`): WER/CER, chrF++, trafność glosariusza, RTF etapów i p95 opóźnienia e2e.
Wynik w granicach progu (równy) przechodzi.

## Oceny człowieka 1–5

Skopiuj `scores-template.csv` do `scores.csv` (poza repo lub w `BENCH_SCORES`), wypełnij kolumny
`translation_score` i `tts_score` (1–5) na stałej próbce. `report.mjs` liczy średnie per profil
i pozycja (`item`) i wpisuje je do kolumny „Oceny 1–5”. Obsługiwany jest też JSON z listą
obiektów o tych samych polach.

## Zestaw referencyjny

- `data/references.json` — manifest: języki (`fr`, `it`, `es`, `pt`, `de`, `en`), warunki trudne
  (pogłos, organy, mikrofon z wzmacniacza, cisza, nazwy własne), pliki referencyjne w repo i
  slot `audioSha256` dla nagrań poza repo.
- Nagranie o nazwie `audioFile` z manifestu jest mierzone względem tekstu `data/<reference>`
  (WER, CER, WER terminów glosariusza); bez referencji `local.mjs` zapisuje tylko WER względem
  transkrypcji Whispera (z `online.mjs`), oznaczony jako przybliżony.
- SHA-256 nagrania (PowerShell): `Get-FileHash -Algorithm SHA256 nazwa.16k.wav`; wpisz do
  `audioSha256` w manifeście. Nagrań nie commituj.

## Metryki i testy

- `lib.mjs`: `wordErrorRate`, `percentileStats` (p50/p95/max), `realTimeFactor`, `glossaryAccuracy`, WAV, VAD, prompt MT.
- `wer.mjs`: `charErrorRate` (CER), `termErrorRate` (WER terminów glosariusza).
- `quality.mjs`: `hasPreamble`, `numbersPreserved`, `isPolish`/`polishScore`, `sentenceCount`/`sentenceRatio`.
- `chrf.mjs`: chrF++.
- Testy deterministyczne (bez modeli i sieci) wchodzą w `npm run test`:
  `tests/unit/live-mass-*.test.mjs`.
- Czas etapów i backpressure w Rust: `apps/broadcaster` (`Clock`, `ManualClock`, `cargo test`).

## Macierz kombinacji (ADR-0108, issue #598)

- `matrix.json` — deklaratywna macierz wariantów (redukcja szumu, VAD/pakiety, normalizacja, STT/MT/TTS, profile). Klucze/ścieżki tylko przez `BENCH_*` env.
- `matrix.mjs` — walidacja schematu.
- `matrix-runner.mjs` — eliminacja etapami → pełna siatka finalistów, zapis wyników do `BENCH_OUT`, wznowienie po przerwaniu (pomija gotowe kombinacje). `runCombo` jest wstrzykiwane (testy bez modeli). Dla profili lokalnych `runCombo` musi zwracać `costPerHourUsd: 0` i `vramGiB` — brak metryki przy skończonym limicie to naruszenie ograniczenia, a brak kosztu liczy się w rankingu gorzej niż limit.
- `pareto.mjs` — front Pareto (jakość/p95/koszt) i wybór zwycięzcy na profil.
- Raport macierzy: `docs/benchmarks/live-mass-matrix.md` (znaczniki `<!-- matrix:start/end -->`, uzupełniane przez `report.mjs`).
