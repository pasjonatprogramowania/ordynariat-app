# ADR-0099: Tryb rozmowy na żywo ze STT w chmurze (Cloudflare Whisper)

- **Status:** Zastąpiony przez ADR-0105
- **Data:** 2026-12-15
- **Zweryfikowano z kodem:** 2026-12-15
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** #359, ADR-0059, ADR-0080, ADR-0093, `apps/api/hooks/cloudflareAi.pb.js`, `apps/web/src/features/translator/`, `apps/web/src/views/TranslatorView.vue`

## Kontekst

Issue #359 zakładał tryb rozmowy na żywo (mowa → tekst → tłumaczenie) w pełni lokalnie:
Whisper ONNX w przeglądarce, VAD i m2m100 na telefonie. Wymagałoby to pobrania kilkuset
megabajtów modeli mowy przed pierwszą rozmową i działania na słabszych telefonach z opóźnieniem
zależnym od urządzenia. W repozytorium działa już serwerowe proxy Cloudflare Workers AI
(ADR-0080, ADR-0093): `POST /api/ordynariat/ai/cloudflare/transcribe` nagrywa mowę modelem
Whisper i tłumaczy tekst (m2m100) tą samą trasą, której używa tłumaczenie Mszy na żywo
(`useLiveTranslation.ts`, `LiveMassView.vue`).

Właściciel zdecydował (2026-12-15), że tryb rozmowy nie musi być w pełni lokalny:
rozpoznawanie mowy ma korzystać z istniejącej trasy `transcribe` (Whisper na Workers AI),
a nie z nowego modelu ONNX w przeglądarce. Decyzja zastępuje założenie „w pełni lokalnie”
z #359.

## Decyzja

Przyjmujemy tryb rozmowy na żywo w tłumaczu oparty o istniejącą trasę
`POST /api/ordynariat/ai/cloudflare/transcribe`:

- **Nagrywanie:** `MediaRecorder` w przeglądarce zapisuje pojedynczy fragment wypowiedzi
  (do pamięci urządzenia, bez zapisu trwałego). Użytkownik wybiera mówcę: „Mówię po polsku”
  albo „Mówię po <język rozmówcy>”; stop kończy fragment i wysyła go do transkrypcji.
- **Co opuszcza telefon:** nagranie audio jednego fragmentu wypowiedzi (base64) wraz z kodami
  języków źródłowego i docelowego trafia przez API PocketBase do Cloudflare Workers AI
  (Whisper STT, następnie m2m100 MT). Zgoda użytkownika jest wymagana i współdzielona
  z istniejącym kluczem zgody Cloudflare (`CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY`).
- **Brak przechowywania nagrań:** serwer (`cloudflareAi.pb.js`) przekazuje nagranie do
  Cloudflare i zwraca tekst; nie zapisuje nagrania ani transkrypcji w bazie. Klient trzyma
  fragmenty wyłącznie w pamięci sesji widoku i nie zapisuje ich w `localStorage`.
- **Tłumaczenie tekstu:** odbywa się w tej samej trasie chmurowej (`/transcribe` zwraca
  `sourceText` i `translatedText`). Lokalny tłumacz dokumentów (ADR-0059) nie jest angażowany
  w tryb rozmowy, żeby nie ładować drugiego zestawu modeli obok chmurowego STT.
- **Brak sieci, brak logowania lub wyłączone Cloudflare:** UI pokazuje jawny komunikat stanu
  (offline / błąd), nie pusty ekran i nie udaje tłumaczenia lokalnego.

Trasa `transcribe` podlega flagom funkcji per grupa (ADR-0093). PR #538 mapuje ją na funkcję
`msza`; po jego merge'u trasa `transcribe` musi obsługiwać także funkcję `tlumacz`
(tryb rozmowy w tłumaczu).

## Konsekwencje

### Pozytywne
- Zero nowych zależności i zero pobierania modeli mowy: pierwsza rozmowa działa od razu
  po zalogowaniu i zaznaczeniu zgody.
- Jakość STT nie zależy od klasy telefonu (Whisper large-v3-turbo w chmurze).
- Jedna trasa, jeden limit i jedna zgoda z tłumaczeniem Mszy — mniej kodu i spójne RODO.

### Negatywne / koszty
- Tryb rozmowy wymaga internetu i zalogowania; nie działa w terenie bez zasięgu (w przeciwieństwie
  do lokalnego tłumacza dokumentów).
- Każda wypowiedź zużywa dzienny limit Cloudflare AI i neurony (STT + MT) oraz opuszcza telefon
  jako nagranie audio — trzeba to jasno komunikować przed zgodą.
- Zależność od konfiguracji Cloudflare na serwerze; przy wyczerpanym limicie rozmowa nie ma
  fallbacku lokalnego.

### Neutralne
- Nagrania i transkrypcje nie są zapisywane na serwerze ani trwale na urządzeniu; historia
  rozmowy żyje tylko w pamięci widoku.
- Weryfikator tłumaczeń (ADR-0061) i TTS nie są częścią trybu rozmowy.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Whisper ONNX + VAD w pełni lokalnie (pierwotny #359) | Kilkaset MB pobierania przed rozmową, słaba wydajność na słabszych telefonach, nowy kod VAD i drugi zestaw modeli w pamięci |
| Nowa dedykowana trasa STT oddzielna od `/transcribe` | Duplikuje istniejące proxy Cloudflare, limity i zgodę; bez potrzeby |
| Zapisywanie nagrań lub historii rozmowy na serwerze | Zbędne dane osobowe (RODO, AGENTS § 5); owner nie wymaga historii trwałej |
| TTS w trybie rozmowy | Brak istniejącego TTS w repozytorium; dodanie silnika to osobna decyzja |

## Powiązane

- Issues: #359, #538
- ADR: `docs/adr/0059-lokalne-tlumaczenie-dokumentow-onnx.md`, `docs/adr/0080-cloudflare-workers-ai-provider.md`, `docs/adr/0093-flagi-funkcji-per-grupa.md`
- Kod: `apps/api/hooks/cloudflareAi.pb.js`, `apps/web/src/features/translator/`
