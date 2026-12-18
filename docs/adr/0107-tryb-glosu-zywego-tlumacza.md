# ADR-0107: Tryb głosu żywego tłumacza w nadawcy (mikrofon bez STT/MT/TTS)

- **Status:** Proponowany
- **Data:** 2026-12-18
- **Decydenci:** agent (issue #597), do akceptacji właściciela w PR
- **Dotyczy:** [#597](https://github.com/pasjonatprogramowania/ordynariat-app/issues/597), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), `apps/broadcaster/src/{voice,sink,session}.rs`, `apps/api/hooks/lib/liveMass.js`, `packages/api-client/src/repositories/liveMassRepo.ts`, `apps/web/src/views/LiveMassView.vue`

## Kontekst

ADR-0105 wprowadził jeden kanał dystrybucji (Icecast, punkt montowania `/msza.mp3`, najwyżej
jedna transmisja) i dwa tryby maszynowego potoku: `Mode::Local` i `Mode::Online` (STT →
tłumaczenie → TTS). Na pielgrzymce często jest jednak **żywy tłumacz**, który mówi do mikrofonu
na bieżąco. Przepuszczanie jego głosu przez STT/MT/TTS dokłada opóźnienie, wymaga modeli albo
kluczy i pogarsza zrozumiałość; wystarczy przesłać ten sam głos słuchaczom.

## Decyzja

Wprowadzamy trzeci tryb pracy nadawcy — **głos na żywo** (`voice`) — obok trybów maszynowych
(`machine`: lokalny i online). Tryby wykluczają się przez wspólne `BroadcastSlot`
(ADR-0105 pkt 2): druga transmisja w dowolnym trybie przy aktywnej dostaje `AlreadyLive`.

### 1. Potok głosu (`apps/broadcaster/src/voice.rs`)

- `VoicePipeline<S: Sink>` przyjmuje ramki PCM mono (`push`), buforuje je i wysyła do `Sink`
  porcjami po **200 ms** (konfigurowalne `chunk_ms` w zakresie 100–250 ms) — nie per wypowiedź.
  Dzięki temu strumień jest ciągły, a opóźnienie samego potoku to jeden bufor.
- Bez przetwarzania (`processing: None`) próbki trafiają do `Sink` **identyczne** (pass-through).
- Opcjonalne przetwarzanie w czystym Rust, bez zależności:
  1. filtr górnoprzepustowy (domyślnie 80 Hz) — usuwa szum sieciowy i dudnienie mikrofonu;
  2. bramka szumu (próg RMS w dBFS na porcję) — cisza poniżej progu idzie jako zera;
  3. normalizacja szczytu do zadanego poziomu (z limitem wzmocnienia), jeśli włączona.
- `mute()` / `unmute()`: pauza mikrofonu wysyła **ciszę tej samej długości** porcji, strumień
  nie jest zrywany i nie zmienia się jego timing.
- `level()` zwraca RMS i szczyt w dBFS (dla wskaźnika poziomu w UI). `stats()` liczy wysłane
  próbki, czas nadawania (z próbek i częstotliwości) i błędy wyjścia. Błąd `Sink` zwiększa
  licznik i nie zatrzymuje potoku — następne porcje idą dalej (automatyczne wznowienie po
  odzyskaniu połączenia robi warstwa `Sink`, nie potok).
- `AudioInput` to interfejs wejścia (`read(&mut [f32]) -> Result<usize, AudioError>`).
  **Przechwytywanie z urządzenia odroczone:** wybór biblioteki `cpal` (licencja MIT/Apache-2.0,
  oficjalne wsparcie WASAPI / CoreAudio / ALSA) i implementacja `CpalInput` dojdą razem z oknem
  Tauri w części E ADR-0105 (`shortcut: ... — issue #597`). Rdzeń nie dodaje zależności.

### 2. Opóźnienie

Cel: **< 2 s** od mówienia do słuchacza w tej samej sieci komórkowej. Potok głosu nie ma
kolejki wypowiedzi ani silników — opóźnienie to porcja (200 ms) + bufor Icecasta + dekoder
przeglądarki; bez kompresji sieciowej powinno zmieścić się z zapasem. Pomiar z zegarem w
warunkach rzeczywistych należy do #596; test jednostkowy sprawdza czas nadawania z licznika
próbek.

### 3. Oznaczenie trybu dla słuchaczy

- Nadawca wysyła do Icecasta nagłówek `Ice-Genre: voice` albo `Ice-Genre: machine`
  (`StreamMode` w `sink.rs`, pole `mode` w `IcecastTarget`).
- `statusFromIcecast` w `apps/api/hooks/lib/liveMass.js` czyta z `status-json.xsl` pole
  źródła `genre` i zwraca `mode: 'voice' | 'machine'` (brak/nieznana wartość = `machine`
  dla zgodności ze starszym nadawcą). `GET /api/ordynariat/live-mass/status` zwraca
  `{ live, mode }`.
- `LiveMassView.vue` pokazuje „Tłumacz na żywo” (voice) albo „Tłumaczenie automatyczne”
  (machine), gdy transmisja trwa. Brak nowej kolekcji i migracji — status nadal jest liczony
  na bieżąco z Icecasta.

### 4. Zakres tego zadania

W repo jest rdzeń i kontrakt (Rust + API + odbiornik). Okno Tauri i UI nadawcy (wybór
mikrofonu, wskaźnik poziomu, odsłuch, Start/Stop, liczniki) należą do części E ADR-0105 i nie
są częścią #597.

## Konsekwencje

### Pozytywne

- Żywy tłumacz nie płaci opóźnienia ani kosztu STT/MT/TTS; działa na komputerze bez GPU i bez
  kluczy dostawców.
- Ten sam kanał Icecasta, bilety i odtwarzacz `/msza` — zero nowych tras i infrastruktury.
- Słuchacz wie, czego słucha (`mode` w statusie), bez nowego modelu danych.

### Negatywne / koszty

- Przetwarzanie sygnału i przechwytywanie z urządzenia (`cpal`) to nowy kod; na razie
  przechwytywanie jest odroczone do części E (issue #597).
- Tryb głosu nie ma tłumaczenia maszynowego — słuchacz słyszy język tłumacza, co jest
  zamierzone.

### Neutralne

- `Mode::Local` / `Mode::Online` w `pipeline.rs` zostają podtrybami maszynowymi; tryb najwyższego
  poziomu to `StreamMode::{Voice, Machine}` w `sink.rs`.
- `Ice-Genre` jest widoczne w `status-json.xsl` Icecasta (strona statusu nie jest wystawiana
  przez Caddy).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Osobny punkt montowania Icecasta dla głosu | Podwaja limit jednej transmisji i wymaga zmian w Caddy, API i odbiorniku; ten sam kanał wystarcza. |
| Zapis trybu w nowej kolekcji PocketBase | Migracja i sprzątanie po zerwanej transmisji; Icecast już niesie metadane źródła w `status-json.xsl`. |
| Przetwarzanie przez zewnętrzne biblioteki DSP | Nowa zależność i licencja tylko dla filtra, bramki i normalizacji, które w czystym Rust mają kilkadziesiąt linii. |
| Opóźnienie strumienia do końca wypowiedzi (jak w trybie maszynowym) | Zbędny bufor i opóźnienie > 2 s; głos ma iść ciągłymi porcjami. |
| Tauri/UI nadawcy w tym zadaniu | Okno nadawcy to część E ADR-0105; tutaj tylko rdzeń i kontrakt dla przyszłego okna. |

## Powiązane

- Issues: #597, #583 (ADR-0105), #594 (E2E odtwarzacza), #596 (pomiar opóźnienia)
- Dokumentacja: [`apps/broadcaster/README.md`](../../apps/broadcaster/README.md), `infra/icecast/icecast.xml`
