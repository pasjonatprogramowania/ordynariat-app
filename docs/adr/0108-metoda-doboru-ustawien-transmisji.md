# ADR-0108: Metoda doboru ustawień transmisji tłumaczenia mszy

- **Status:** Proponowany
- **Data:** 2026-12-18
- **Decydenci:** agent (issue #598), do akceptacji właściciela w PR
- **Dotyczy:** [#598](https://github.com/pasjonatprogramowania/ordynariat-app/issues/598), benchmark [`tests/eval/live-mass/`](../../tests/eval/live-mass/), nadawca [`apps/broadcaster/src/`](../../apps/broadcaster/src/), raport [`docs/benchmarks/live-mass-matrix.md`](../benchmarks/live-mass-matrix.md); uzupełnia [ADR-0105](0105-transmisja-tlumaczenia-mszy.md)

## Kontekst

ADR-0105 wybrał wstępny zestaw lokalny (Nemotron Q8_0 + Hy-MT2-1.8B Q8_0 + Chatterbox Q8_0)
na podstawie jednego przebiegu benchmarku (#596, metryki WER/CER/chrF++/glosariusz/RTF/p95).
Potok ma jednak wiele wymiennych ustawień (redukcja szumu, VAD, długość paczki, normalizacja,
model i kwantyzacja STT/MT/TTS, sprzęt), a ich pełny iloczyn kartezjański jest zbyt duży, by
mierzyć go w ciemno. Potrzebna jest powtarzalna metoda doboru ustawień i rejestrowania wyników,
zanim zmienimy domyślne modele.

## Decyzja

Przyjmujemy **dwuetapowy dobór ustawień oparty na eliminacji, a potem pełnej siatce finalistów**,
z jawną funkcją celu, twardymi ograniczeniami i frontem Pareto. Ten ADR ustala metodę i narzędzia;
**nie zmienia domyślnych modeli ani zestawów z ADR-0105**. Zmiana domyślnych modeli nastąpi
osobnym ADR po uzyskaniu wyników na sprzęcie.

### 1. Macierz wariantów (`tests/eval/live-mass/matrix.json`)

Warianty są deklaratywne (JSON walidowany w kodzie); klucze/API tylko przez zmienne środowiskowe,
ścieżki modeli przez `BENCH_*` — nic na sztywno, zero sekretów i binarek w repo.

Etapy i warianty (minimum z #598):

| Etap | Warianty |
| --- | --- |
| Redukcja szumu | `none`, `rnnoise`, `deepfilternet3`, `gate-hpf` (bramka + filtr górnoprzepustowy) |
| VAD | silnik: `silero`, `webrtc`, `builtin`; pakiet: 560 / 1120 / 2240 ms; progi ciszy/mowy |
| Normalizacja | `none`, `rms-agc`, `compressor` (zewnętrzny) |
| STT | model + kwantyzacja: Nemotron f16/q8_0/q4_k, whisper.cpp large-v3-turbo i small; online: Soniox, Cloudflare Whisper |
| MT | model + kwantyzacja: Hy-MT2 1.8B/7B (Q4_K_M/Q8_0); online: Soniox MT, OpenRouter |
| Glosariusz | z glosariuszem / bez |
| TTS | model + kwantyzacja: Chatterbox f16/q4_k_m/q8_0; online: Inworld TTS-2 |
| Profil sprzętu | `gpu`, `cpu`, `mac`, `online-tani`, `online-najlepszy` (limity VRAM/RAM/koszt) |

`rnnoise`/`deepfilternet3` są wariantami zewnętrznymi w macierzy (wymagają binarki/modelu podanego
env); implementacje wbudowane w Rust to wyłącznie `none`/`gate-hpf`/normalizacja (§ 4). Warianty
modeli mają `kind`: `local` (ścieżka modelu przez env), `external` (binarka przez env) albo `online`
(klucz API tylko przez `keyEnv`, np. `BENCH_SONIOX_API_KEY`). Profile `online-*` biorą wyłącznie
warianty online (i wbudowane przetwarzanie), profile lokalne odwrotnie; bazą kombinacji dla online jest
`baselineOnline`, dla lokalnych `baseline` (wymusza to walidator `matrix.mjs`).

### 2. Eliminacja etapami → siatka finalistów

1. **Eliminacja (per etap, sekwencyjnie):** etapy rozgrywamy po kolei. Dla pierwszego etapu bazą jest
   `baseline` macierzy; dla każdego kolejnego bazą jest zwycięzca etapów już rozegranych („najlepsze STT
   na zwycięskim przetwarzaniu”, nie na bazie). W obrębie etapu iterujemy jego warianty na aktualnej
   bazie. Dla każdego wariantu liczymy metryki (WER, CER, chrF++, trafność glosariusza, RTF ASR/MT/TTS,
   p50/p95/max e2e, VRAM, koszt/h). Odrzucamy warianty łamiące twarde ograniczenia. Z reszty zostawiamy
   najlepsze `N` (parametr macierzy) wg funkcji celu etapu, a najlepszy z nich staje się bazą następnego
   etapu.
2. **Siatka finalistów:** iloczyn kartezjański finalistów ze wszystkich etapów. Mierzymy end-to-end.
3. **Wynik:** front Pareto + jeden zwycięzca na profil sprzętu.

Runner (`matrix-runner.mjs`) przyjmuje wstrzykiwaną funkcję `runCombo` (w testach atrapa, w realnym
przebiegu wywołanie skryptów bench), zapisuje wynik każdej kombinacji jako JSON poza repo (`BENCH_OUT`)
i **wznawia** przerwany przebieg (pomija kombinacje z gotowym plikiem wyniku). Plik wyniku ma nazwę
skrótu sha1 klucza kombinacji (klucz jest też w JSON), zapis jest atomowy (`.tmp` + rename), a przy
wznowieniu `constraints` i `score` są przeliczane z zapisanych metryk bieżącymi limitami i wagami;
uszkodzony JSON albo niezgodne combo/profil unieważniają plik (kombinacja liczona ponownie).

### 3. Funkcja celu, ograniczenia, front Pareto

**Twarde ograniczenia** (kombinacja odrzucona, gdy naruszone):

- `p95 e2e <= maxE2eP95Ms` profilu,
- `RTF < 1.0` dla każdego etapu lokalnego (ASR/MT/TTS) wymaganego przez profil,
- `vramGiB <= limit` profilu (gdy podane),
- `costPerHourUsd <= limit` profilu (online).

Wyjątek: profil `cpu` dopuszcza TTS `RTF < 17.0` (`maxTtsRtf` w macierzy) — synteza na CPU
nie nadąża 1:1 za mową, ale krótkie zdania i kolejka nadążają za transmisją; ASR/MT na CPU
nadal muszą mieć RTF < 1.0.

**Funkcja celu** (do rankingu w eliminacji; niższa = lepsza, po przejściu ograniczeń):

`score = w.wer*WER + w.cer*CER + w.chrf*(1-chrF) + w.gloss*(1-glossary) + w.p95*p95e2e/maxE2eP95Ms + w.rtf*max(asrRtf,mtRtf,ttsRtf) + w.cost*costPerHourUsd`

Wagi `w.*` są w macierzy (jawne, wersjonowane). Metryki brakujące (`null`/`undefined`) oraz
niefinitne (`NaN`, `Infinity`) nie dają „darmowej” wygranej: przy skończonym limicie profilu są
naruszeniem twardego ograniczenia (brak dowodu = nie przechodzi), a w rankingu liczą się gorzej niż
limit — p95 = `2 × maxE2eP95Ms`, RTF = `2.0`, koszt = `2 × maxCostPerHourUsd`
(przy limicie 0 stała kara 1). Spójnie z frontem
Pareto (`pareto.mjs`), gdzie brak kosztu/p95 to `+Infinity`.

**Front Pareto** (`pareto.mjs`): zbiór kombinacji niezdominowanych w przestrzeni
(`jakość↑`, `p95 e2e↓`, `koszt/h↓`), gdzie jakość to skalar `q = 1 - (WER + CER + (1-chrF) + (1-glossary))/4`.
Zwycięzca profilu = kombinacja na froncie minimalizująca funkcję celu profilu (profile mogą różnić
wagi i limity, np. `online-tani` waży koszt, `online-najlepszy` waży jakość). Wagi profilu
(`profiles.*.weights`, walidowane w `matrix.mjs`) nadpisują wagi globalne zarówno w rankingu eliminacji,
jak i przy wyborze zwycięzcy; domyślnie spadają do wag macierzy. Runner zapisuje front Pareto
w raporcie JSON (`front`), a `report.mjs` renderuje go jako osobną sekcję.

### 4. Wstępne przetwarzanie w Rust

`apps/broadcaster/src/preprocess.rs` definiuje trait `Preprocessor` (wejście/wyjście: ramka `f32`
mono 16 kHz) i implementacje bez zależności zewnętrznych: filtr górnoprzepustowy, bramka szumu,
normalizacja głośności RMS AGC (`rms-agc`). AGC ma **wolno wygładzane wzmocnienie** (stała czasowa
~2 s), a wejście poniżej progu mowy VAD (`VadOptions::speech_threshold`, przekazywany do konfiguracji
normalizatora) **nigdy nie jest podnoszone ponad ten próg**: docelowe wzmocnienie jest ograniczone do
`0,9 × próg / poziom`. `noise_floor` (domyślnie 0.003) chroni ciszę: wzmocnienie per ramka
zamieniałoby szum w mowę przed VAD. Potok (`pipeline.rs`) przyjmuje opcjonalny
preprocessor (domyślnie `None`) wywoływany przed VAD — ten sam kod służy w benchmarku i w nadawcy.
Warianty `rnnoise`/`deepfilternet3` pozostają zewnętrznymi etapami macierzy (brak wiązań natywnych
w tym repo), a `compressor` to wariant zewnętrzny `[PLANOWANE]` (issue #602; brak implementacji
w Rust; binarka podawana przez `BENCH_COMPRESSOR_BIN`).

## Konsekwencje

### Pozytywne

- Dobór ustawień jest powtarzalny i audytowalny (macierz + wyniki JSON + raport), a nie „na czuja”.
- Eliminacja etapami ogranicza liczbę realnych przebiegów względem pełnego iloczynu.
- Front Pareto pokazuje kompromisy zamiast jednej liczby; profil wybiera jawnie.
- Preprocessing w Rust jest testowalny na sygnałach syntetycznych i współdzielony przez benchmark i nadawcę.

### Negatywne / koszty

- Realne przebiegi wymagają sprzętu, modeli i nagrań poza repo (operator uruchamia ręcznie).
- Metryka jakości to proxy (WER/chrF/glosariusz); ocena 1–5 człowieka nadal potrzebna (ADR-0105).
- Wbudowane preprocessory (HPF/gate/normalizacja) są proste; RNNoise/DeepFilterNet wymagają osobnej integracji.

### Neutralne

- Wyniki i modele pozostają poza repo (`BENCH_OUT`, `BENCH_MODELS`, `E:/ordynariat-models/...`).
- `matrix.json` opisuje warianty; nie wymusza obecności binarek na maszynie deweloperskiej.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Pełny iloczyn kartezjański od razu | Zbyt wiele kombinacji (setki) przy długich przebiegach E2E; eliminacja etapami tnie koszt. |
| Ręczny dobór po jednym parametrze | Nie powtarzalne, brak śladu i frontu kompromisów. |
| Dobór tylko jedną liczbą (bez Pareto) | Ukrywa kompromis jakość/opóźnienie/koszt; różne profile potrzebują różnych wag. |
| Wpięcie RNNoise/DeepFilterNet jako zależności Rust w repo | Zależności natywne/binary sidecar i licencje; na razie warianty zewnętrzne w macierzy, wbudowane tylko proste filtry. |

## Powiązane

- Issues: [#598](https://github.com/pasjonatprogramowania/ordynariat-app/issues/598), [#596](https://github.com/pasjonatprogramowania/ordynariat-app/issues/596), [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583)
- ADR: [ADR-0105](0105-transmisja-tlumaczenia-mszy.md)
- Dokumentacja: [`docs/benchmarks/live-mass-matrix.md`](../benchmarks/live-mass-matrix.md), [`tests/eval/live-mass/README.md`](../../tests/eval/live-mass/README.md)
