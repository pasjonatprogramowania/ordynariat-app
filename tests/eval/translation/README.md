# Ewaluacja tłumacza: z weryfikatorem i bez (ADR-0061)

Porównuje dwa warianty na 60 próbkach `fr → pl` (50 czystych i 10 z błędami OCR, treści fikcyjne):

- **A**: sam `Xenova/m2m100_418M` (jak dziś w aplikacji);
- **B**: A + weryfikator `onnx-community/Qwen3-0.6B-ONNX`; wynik B to przekład z przyjętymi propozycjami poprawek.

Oba warianty używają kodu z `packages/shared` (`splitTextIntoChunks`, `verifySegments`), tego samego co worker przeglądarki. W Node działają przez `@huggingface/transformers` na CPU w wariancie `q8`, czyli jak ścieżka WASM w aplikacji. Ścieżki WebGPU (`q4f16`) ta ewaluacja nie mierzy.

## Wymagania

- Node 24 (uruchamia pliki `.ts` z `packages/shared` bez kompilacji).
- Ollama z modelem sędziego (domyślnie `qwen3-8b-agent`; zmienna `EVAL_JUDGE_MODEL`). Sędzia działa lokalnie, nic nie wychodzi do zewnętrznych API.
- Około 1,1 GB miejsca na wagi w `tests/eval/translation/.cache` (ignorowane przez git).

`promptfoo` (MIT) uruchamiasz przez `npx` z przypiętą wersją, poza `package.json` (ADR-0061).

## Uruchomienie

```bash
cd tests/eval/translation
# 1. Walidacja sędziego: wszystkie 8 przypadków musi przejść, inaczej ocen sędziego nie liczymy.
npx promptfoo@0.126.0 eval -c judge-validation.yaml --no-cache
# 2. Zbiór testowy, 3 powtórzenia (szum).
for i in 1 2 3; do npx promptfoo@0.126.0 eval -c promptfooconfig.yaml --filter-metadata split=test --no-cache -o results-$i.json; done
# 3. Raport A vs B.
node report.mjs results-1.json results-2.json results-3.json
```

Próbki `split=train` służą tylko do strojenia promptu weryfikatora. Raport do PR liczymy wyłącznie na `split=test`.

## Metryki

| Metryka                    | Jak liczona                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| chrF++                     | `asserts/chrf.mjs`, n-gramy znakowe 1–6 i słowne 1–2 wobec tłumaczenia wzorcowego; nie zależy od LLM |
| liczby                     | `asserts/numbers.mjs`, każda liczba z wzorca obecna w wyniku                                         |
| sens, znaczenie, gramatyka | `llm-rubric`, trzy osobne kryteria binarne oceniane przez sędziego                                   |
| regresja                   | odsetek próbek dobrych w A (wszystkie 3 kryteria), które w B przestały spełniać kryteria             |
| czas                       | `latencyMs` z promptfoo na próbkę (CPU, bez WebGPU)                                                  |

## Próg wdrożenia

Weryfikator można włączyć jako zalecany, gdy na zbiorze testowym spełnia wszystkie trzy warunki:

1. „wszystkie 3 kryteria” w B są wyższe niż w A o więcej niż rozrzut między powtórzeniami;
2. chrF++ w B nie jest niższe niż w A;
3. regresja nie przekracza 5%.

Bez spełnienia progu weryfikator zostaje opcją domyślnie wyłączoną, a UI tylko oznacza wątpliwe fragmenty.
