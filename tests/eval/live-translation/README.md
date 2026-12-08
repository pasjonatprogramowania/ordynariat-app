# Benchmark trybu „Msza” (issue #409)

Skrypt mierzy jakość i czas lokalnego STT (Whisper) oraz MT (m2m100) na jednym pliku
audio. Wyniki i wnioski: [docs/benchmarks/live-mass-translation.md](../../../docs/benchmarks/live-mass-translation.md).

## Wejście

- `data/fr_reading.txt` — dokładna treść francuska (referencja WER),
- `data/pl_reading.txt` — polska referencja tłumaczenia (chrF),
- `data/reading.f32` — surowe próbki 16 kHz mono, f32le (nie commitowane).

Przygotowanie audio (ffmpeg + dowolny TTS lub nagranie):

```bash
ffmpeg -y -i lecture.wav -ar 16000 -ac 1 -f f32le data/reading.f32
```

## Uruchomienie

```bash
node tests/eval/live-translation/bench.mjs [data/reading.f32]
```

Skrypt ładuje kolejno `whisper-tiny`, `whisper-base`, `whisper-small` (q8) oraz
`m2m100_418M` (q8), mierzy RTF, WER, chrF, czas ładowania i szczytowy RSS, a wynik
zapisuje do `.bench-results.json`. Modele pobiera `@huggingface/transformers` do
własnego cache (nie do repo). Pierwsze uruchomienie może pobrać ~900 MB.
