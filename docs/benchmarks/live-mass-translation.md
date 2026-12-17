# Benchmark: tłumaczenie mszy na żywo (issue #409)

Data: 2026-12-07. Raport towarzyszy [ADR-0070](../adr/0070-tlumaczenie-mszy-na-zywo-offline.md).

> **Historyczny.** Tłumaczenie mszy w przeglądarce zastąpiła transmisja z aplikacji nadawcy
> ([ADR-0105](../adr/0105-transmisja-tlumaczenia-mszy.md)); skrypty `tests/eval/live-translation/`
> usunięto. Aktualny pomiar: [`live-mass-broadcast.md`](live-mass-broadcast.md).

## Środowisko

| Element | Wartość |
| --- | --- |
| CPU | AMD Ryzen 7 6800H, 8 rdzeni / 16 wątków |
| RAM | 32 GB |
| System | Windows 11, Node.js 24.11.1 |
| Runtime | `@huggingface/transformers` 4.3.2, ONNX Runtime CPU, kwantyzacja `q8` |
| Audio | 16 kHz mono, 26,1 s i 6,0 s |

To **nie jest** telefon. Wyniki są dolnym ograniczeniem opóźnienia: telefon z tym samym
modelem WASM będzie wolniejszy (orientacyjnie 2–4×), dlatego w UI jest jawny licznik
opóźnienia, a kolejka ma limit 4 segmentów.

## Dane testowe

Francuskie czytanie z Iz 11,1–10 (Advent), wygenerowane syntetycznym głosem
`fr-FR-YvesNeural` (edge-tts), 16 kHz mono. Referencja transkrypcji to dokładny tekst
wejściowy (bez błędów), więc WER mierzy wyłącznie model. Referencja tłumaczenia to polski
tekst czytania (Biblia Tysiąclecia, fragment); tłumaczenie oceniane chrF i ręcznie.

Pliki referencyjne: `tests/eval/live-translation/data/fr_reading.txt`,
`tests/eval/live-translation/data/pl_reading.txt`.

Ograniczenie: syntetyczny głos jest czystszy niż mikrofon w kościele. Nagrania z realnych
mszy (czytanie, homilia, śpiew, cisza) należy dołożyć przed decyzją o domyślnym modelu;
skrypt benchmarku przyjmuje surowe próbki `f32le` 16 kHz mono (plik `.f32`, bez nagłówka WAV).

## Metryki

- **WER** — odległość edycyjna na słowach po usunięciu diakrytyków i interpunkcji.
- **RTF** — czas transkrypcji / długość audio; < 1,0 znaczy szybciej niż czas rzeczywisty.
- **Peak RSS** — szczyt pamięci procesu Node po załadowaniu i transkrypcji.
- **chrF** — charakter n-gramowy F-beta (β=2) tłumaczenia względem referencji PL.

## Wyniki ASR (Whisper q8)

| Model | Audio | Ładowanie | Transkrypcja | RTF | WER | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `whisper-tiny` | 26,1 s | 20,5 s | 6,74 s | 0,26 | 39,7% | 519 MB |
| `whisper-tiny` | 6,0 s | 1,9 s | 3,62 s | 0,60 | —* | 553 MB |
| `whisper-base` | 26,1 s | 4,0 s | 14,69 s | 0,56 | 29,5% | 716 MB |
| `whisper-base` | 6,0 s | 6,6 s | 4,23 s | 0,70 | —* | 727 MB |
| `whisper-small` | — | — | — | — | — | — |

\* Krótkie wycinki 6 s służyły tylko do pomiaru RTF; WER dla nich porównywałby transkrypcję z pełnym 26-sekundowym tekstem, więc nie jest podawany.

### Przykład: `whisper-base`, 26 s

> En ce jour-là, un ramot sortira de la sush de Gesser, père de David, un rejeton jaillera
> de Seracine. Sur lui reposera l'esprit du Seigneur, l'exprie de sagesse et de
> discernement, lsprie des conseils et de force, l'sprie du connaissance et de crainte du
> Seigneur. Il ne jugera pas d'après les apparences, il ne se prononcera pas sur un Widdi.
> Il jugera les pauvres avec équité, …

Błędy dotyczą nazw własnych (`Jessé` → `Gesser`, `souche` → `sush`, `racines` →
`Seracine`) i końcówek, ale sens zdań zostaje. `tiny` gubił więcej terminów i mylił
„esprit” z „expliquer”; na 6 s oba modele mają za mało kontekstu, dlatego UI wysyła
segmenty 0,5–8 s, a nie pojedyncze słowa.

## Wyniki MT (m2m100_418M q8)

| Model | Czas tłumaczenia | chrF | Peak RSS |
| --- | ---: | ---: | ---: |
| `Xenova/m2m100_418M` | — | — | — |

Uzupełniane po zakończeniu przebiegu; skrypt zapisuje `.bench-results.json`.

## Wniosek dla ADR-0070

- `whisper-base` zostaje domyślnym modelem mowy: na 26 s ma o ~10 punktów procentowych
  niższy WER niż `tiny` przy RTF nadal < 1 na desktopie. `tiny` jest zbyt kruchy na
  nazwy własne i terminy liturgiczne.
- RTF 0,56 na 8-rdzeniowym CPU oznacza, że na telefonie trzeba liczyć się z RTF ~1–2.
  Dlatego: segmenty maks. 8 s, kolejka 4 segmentów, jawne pomijanie najstarszych
  (`live-dropped`) i licznik opóźnienia w UI zamiast obietnicy „zawsze 5 s”.
- `small` nie został ukończony w tym przebiegu (pobranie ~250 MB); nie ma podstaw, by
  wybierać go domyślnie na telefon bez WebGPU.

## Odtworzenie

```bash
# 1. Tekst referencyjny i audio (wymaga ffmpeg i edge-tts)
python -m edge_tts --voice fr-FR-YvesNeural \
  --file tests/eval/live-translation/data/fr_reading.txt \
  --write-media /tmp/lecture.mp3
ffmpeg -y -i /tmp/lecture.mp3 -ar 16000 -ac 1 -f f32le /tmp/lecture.f32

# 2. Benchmark (Node, modele pobierane do cache transformers.js)
node tests/eval/live-translation/bench.mjs /tmp/lecture.f32

# 3. E2E w przeglądarce z fałszywym mikrofonem (po pobraniu modeli)
LIVE_TRANSLATION_E2E=1 npx playwright test tests/e2e/live-mass.spec.ts --project=chromium
```

## Braki przed produkcją

1. Nagrania z realnej mszy (4 typy: czytanie, homilia, śpiew, cisza) i pomiar halucynacji.
2. Test 45–60 min na telefonie z 6–8 GB RAM (Soak + pomiar kolejki i temperatury).
3. Porównanie `whisper-small` na WebGPU oraz ewentualnego `whisper-base` z `int8`.
4. Ręczna ocena 1–5 wierności czytań względem oficjalnego tekstu dnia.
