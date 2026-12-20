# Macierz benchmarku transmisji mszy (ADR-0108)

> [PLANOWANE] Wyniki po przebiegu na sprzęcie — issue #598. Ten plik jest szablonem;
> sekcja wyników zostanie uzupełniona przez `tests/eval/live-mass/report.mjs` po realnym
> przebiegu (`BENCH_OUT`).

## Metoda

Dobór dwuetapowy (ADR-0108): eliminacja per etap → pełna siatka finalistów → front Pareto.
Definicja wariantów: `tests/eval/live-mass/matrix.json`. Runner: `tests/eval/live-mass/matrix-runner.mjs`.
Profile: `gpu`, `cpu`, `mac`, `online-tani`, `online-najlepszy`.

## Ograniczenia (twarde)

- p95 opóźnienia e2e ≤ limit profilu
- RTF < 1.0 dla lokalnych etapów ASR/MT/TTS (profil wymaga)
- VRAM ≤ limit profilu
- koszt/h ≤ limit profilu (online)

## Wyniki

<!-- matrix:start -->
_Brak wyników. Uruchom matrix-runner z `BENCH_OUT` i zaktualizuj raport._
<!-- matrix:end -->
