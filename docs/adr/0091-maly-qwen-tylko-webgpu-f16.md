# ADR-0091: Mały Qwen asystenta tylko na WebGPU z shader-f16

- **Status:** Zastąpiony przez ADR-0105
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14
- **Decydenci:** właściciel repozytorium (decyzje autonomiczne agenta wg ustaleń właściciela)
- **Dotyczy:** #460, ADR-0083 (wiersz „Asystent | `small`”), `packages/shared/src/localModels.ts`, `apps/web/src/features/assistant/`

## Kontekst

ADR-0083 opisuje model asystenta `small` (`onnx-community/Qwen3.5-0.8B-Text-ONNX`) z wariantem
WASM `q4`. W praktyce na urządzeniach bez WebGPU z `shader-f16` wariant WASM pobiera ok. 1 GB
i nie daje się załadować (błąd `GatherBlockQuantized` w onnxruntime-web). Użytkownik traci
transfer i czas, a model nie działa. Większość użytkowników to telefony bez tej funkcji.

## Decyzja

Przyjmujemy, że model asystenta `small` jest dostępny wyłącznie na WebGPU z `shader-f16`.
Na pozostałych urządzeniach nie ma planu ładowania przez WASM: pozycja jest wyszarzona
z podanym powodem, przycisk pobierania się nie pokazuje, a domyślnym modelem pozostaje
`standard` (Qwen3-0.6B), który działa na WASM. Zmienia to wyłącznie wiersz `small` w macierzy
ADR-0083; pozostałe wiersze i warianty ADR-0083 obowiązują bez zmian.

## Konsekwencje

### Pozytywne
- Nikt nie pobiera ok. 1 GB modelu, który nie może się uruchomić.
- Komunikat przed pobraniem zamiast błędu po pobraniu.

### Negatywne / koszty
- Urządzenia bez `shader-f16` tracą dostęp do modelu `small`; mają `standard` i `medium`.
- Zapisany wcześniej wybór `small` na takim urządzeniu wymaga migracji do `standard` (osobne zadanie).

### Neutralne
- Rejestr modeli dostaje flagę `requiresF16WebGpu`; inne modele mogą jej użyć w przyszłości.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Inny wariant kwantyzacji WASM dla Qwen3.5-0.8B | Brak działającego wariantu w repozytorium modelu; wymaga osobnych testów na urządzeniach |
| Tylko ostrzeżenie, bez blokady | Użytkownik i tak pobiera ok. 1 GB i dostaje błąd |
| Usunięcie modelu `small` z rejestru | Działa poprawnie na WebGPU-f16; nie ma powodu go odbierać |
