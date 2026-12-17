# ADR-0070: Tłumaczenie mszy na żywo w przeglądarce (VAD + Whisper + m2m100, offline)

- **Status:** Zastąpiony przez ADR-0103
- **Data:** 2026-12-07
- **Decydenci:** właściciel repozytorium (issue #409)
- **Dotyczy:** issue #409, [ADR-0005](0005-pwa-offline-first.md), [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0061](0061-weryfikator-tlumaczen-maly-model.md), `apps/web/src/views/LiveMassView.vue`, `apps/web/src/composables/useLiveTranslation.ts`, `apps/web/src/features/translator/localTranslator.worker.ts`, `apps/web/public/live-vad-worklet.js`

## Kontekst

Pielgrzymi na mszach za granicą (Lourdes, Rzym, Fatima) nie rozumieją homilii i czytań.
Potrzebne są napisy po polsku **na żywo**, na telefonie, w kościele bez stabilnego zasięgu.
Wymagania z issue #409:

- 100% offline po jednorazowym pobraniu modeli; żadne audio ani tekst nie trafia do sieci.
- Opóźnienie od końca zdania do napisu ≤ 5 s (docelowo 3 s).
- Stabilna sesja 45–60 min bez rosnącej kolejki i OOM.
- Dyskretny, ciemny interfejs, pauza/stop, Wake Lock, regulacja czcionki, oryginał + tłumaczenie.
- Modele lekkie, zgodne z licencjami z allowlisty CI (MIT/Apache-2.0/BSD/ISC).

Repozytorium ma już lokalny tłumacz dokumentów (ADR-0059): `m2m100_418M` (q8, MIT)
w Web Workerze, z pobieraniem na żądanie i trwałym Cache Storage. Tę infrastrukturę
należy wykorzystać ponownie, a nie budować drugiego menedżera modeli.

## Decyzja

Wdrażamy **Wariant A: VAD → STT → MT** w jednym Web Workerze:

1. **Przechwytywanie i VAD (bez modelu):** mikrofon → `AudioWorklet` (16 kHz mono, paczki
   1024 próbek = 64 ms) → adaptacyjny detektor mowy oparty o RMS z podłogą szumu.
   Segment kończy 600 ms ciszy, minimalna długość 500 ms, maksimum 8 s, pre-roll 300 ms.
   VAD jest czystą funkcją w `packages/shared/src/liveTranslation.ts` (testy w Node),
   więc nie zależy od modeli ani DOM.
2. **STT:** `onnx-community/whisper-base` (q8, ~85 MB) przez `@huggingface/transformers`
   i `onnxruntime-web` (WASM; jeden wątek bez COOP/COEP, tak jak ADR-0059).
   Whisper `tiny` odrzucono po teście: powtarzał frazy i miał WER > 400% na czytaniu.
   `small` jest zarezerwowany na urządzenia z WebGPU; domyślny telefon dostaje `base`.
3. **MT:** istniejący `Xenova/m2m100_418M` (q8, ~505 MB, MIT) — ten sam cache i ten sam
   pipeline co `/tlumacz`, więc użytkownik nie pobiera drugiego modelu tłumaczącego.
   Wejście: transkrypcja po normalizacji i glosariuszu; wyjście: polski.
4. **Kolejka z backpressure:** segmenty są transkrybowane i tłumaczone sekwencyjnie.
   Kolejka ma limit 4 segmentów; przy RTF > 1 najstarszy segment jest jawnie pomijany
   (UI pokazuje licznik „Pominięto fragmentów”), zamiast rosnącej latency i OOM.
5. **Tryb offline:** `loadAsrPipeline(false)` i `loadTranslatorPipeline(false)` czytają
   wyłącznie Cache Storage; przechwycone `env.fetch` rzuca `OFFLINE_NO_MODELS` zamiast
   po cichu pobierać wagi. Pobranie odbywa się tylko po kliknięciu „Pobierz modele mszy”,
   z paskiem postępu i sumowaniem plików (Whisper 0–40%, m2m100 40–100%).
6. **Glosariusz liturgiczny:** deterministyczne poprawki przed MT (pisownia `Jésus`,
   `Évangile`, `Eucharistie`…) i po MT (wielka litera `Eucharystii`, `Ewangelii`…).
   `m2m100` nie przyjmuje glosariusza w promptcie; prawdziwa interwencja terminologiczna
   wymagałaby modelu instruowanego (HY-MT/Tower), którego `transformers.js` 4.3.2 nie
   obsługuje. Ograniczenie jest świadome i opisane w testach.
7. **UI:** nowa leniwie ładowana trasa `/msza` (`LiveMassView.vue`), publiczna jak
   `/tlumacz`. Ciemny panel OLED, auto-scroll zatrzymywany ręcznym przewinięciem,
   przełącznik oryginał + tłumaczenie, czcionka A−/A+, pauza/wznowienie, stop,
   Wake Lock (z ponownym pobraniem po powrocie do karty) i licznik opóźnienia.
8. **CSP:** bez zmian — `worker-src 'self' blob:`, `script-src 'self' 'wasm-unsafe-eval'`
   i `connect-src https://huggingface.co https://*.hf.co` już obowiązują (ADR-0059).
   AudioWorklet jest ładowany z tego samego origin (`/live-vad-worklet.js`).
   Jedyna zmiana nagłówków: `Permissions-Policy` dopuszcza `microphone=(self)` zamiast
   `microphone=()` (Caddy i `docs/architecture/bezpieczenstwo.md`). Bez tego
   `getUserMedia` kończy się `NotAllowedError` jeszcze przed pytaniem o zgodę.

## Konsekwencje

### Pozytywne

- Zero wysyłania dźwięku: RODO i zaufanie pielgrzymów zachowane; działa w trybie samolotowym.
- Brak nowych zależności npm i brak drugiego cache modeli — Whisper dochodzi do istniejącego
  `transformers-cache`, `m2m100` jest współdzielony z tłumaczem dokumentów.
- VAD i normalizacja są testowalne bez modeli; regresje łapie `vitest` w CI.
- Backpressure jest jawny: użytkownik widzi, że fragment został pominięty, zamiast
  narastającego opóźnienia.

### Negatywne / koszty

- Szczytowy RAM: Whisper-base q8 + m2m100 q8 to około 1,1 GB; na telefonie z 4 GB może
  brakować miejsca. Dlatego STT jest `base`, a nie `small`, i oba modele są zwalniane
  po stopie sesji.
- Na słabym CPU WASM transkrypcja może przekraczać czas rzeczywisty; wtedy kolejka
  ogranicza się do 4 segmentów i część treści jest pomijana. To świadomy kompromis
  jakości/czasu — alternatywą byłoby dopiero WebGPU albo mniejszy model.
- Whisper nadal halucynuje na ciszy/śpiewie. Filtr artefaktów („Dziękuję za obejrzenie”,
  „Sous-titres…”, URL-e, zapętlenia) usuwa najczęstsze przypadki, ale nie gwarantuje
  pełnej odporności; wymaga dalszych nagrań z realnych mszy.
- Glosariusz nie jest prawdziwą terminologią w modelu MT; poprawia pisownię i wielkie
  litery, nie wymusza odmiany ani tłumaczenia pojęć.
- 16 kHz wymaga wsparcia `AudioContext({ sampleRate: 16000 })`; na przeglądarkach,
  które tego nie potrafią, tryb mszy pokazuje czytelny błąd zamiast cichej degradacji.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wariant B: multimodalny LLM audio→PL (Gemma 4 E2B, Voxtral) | `@huggingface/transformers` 4.3.2 nie obsługuje wejścia audio dla LLM w tych architekturach; pobranie 2,6–3,6 GB i RAM ponad budżet telefonu; brak potwierdzonego działania w przeglądarce. |
| `tencent/HY-MT1.5-1.8B` / `Unbabel/Tower-Plus-2B` jako MT | Poza wsparciem `transformers.js` (architektura LLM, nie Seq2Seq) i poza budżetem pobrania; Tower ma licencję niekomercyjną. |
| `google/translategemma-4b-it` | 2,5–3 GB i brak kompatybilnego runtime'u w przeglądarce; na telefonie nie zmieści się obok Whispera. |
| Vosk (model fr ~41 MB) | Szybszy na CPU, ale nowy runtime WASM, osobny hosting modelu i gorsza jakość francuskiego; więcej ruchomych części niż Whisper w istniejącym `transformers.js`. |
| Web Speech API | Wysyła audio do usługi online — łamie wymóg 100% offline i RODO. |
| Backendowy worker STT/MT | Nie działa w kościele bez zasięgu; koszt GPU i wysyłanie dźwięku na serwer. |
| `whisper-small` jako domyślny | Lepsza jakość, ale ~250 MB i wyraźnie wolniejsze dekodowanie na CPU; zostaje jako opcja dla WebGPU w przyszłości. |

## Powiązane

- ADR: [ADR-0005](0005-pwa-offline-first.md), [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0061](0061-weryfikator-tlumaczen-maly-model.md)
- Benchmark: `docs/benchmarks/live-mass-translation.md`
- Testy: `packages/shared/src/liveTranslation.spec.ts`, `apps/web/src/composables/__tests__/useLiveTranslation.spec.ts`
