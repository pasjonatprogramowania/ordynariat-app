# ADR-0082: Własne lustro modeli i automatyczny wybór źródła pobierania

- **Status:** Zatwierdzony
- **Data:** 2026-12-11
- **Decydenci:** właściciel repozytorium (zatwierdzenie przez merge PR)
- **Dotyczy:** [ADR-0059](0059-lokalne-tlumaczenie-dokumentow-onnx.md), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md), [ADR-0073](0073-pobieranie-modeli-offline-w-tle.md), `infra/models/`, `infra/caddy/Caddyfile`, `apps/web/src/features/translator/localTranslator.worker.ts`

## Kontekst

Modele (tłumacz, Whisper, asystent) pobierają się z Hugging Face. Pliki w formacie Xet idą przez jeden
most w USA (`us.aws.cdn.hf.co/xet-bridge-us`) niezależnie od lokalizacji; wariantu EU nie ma
(`eu.aws.cdn.hf.co` nie istnieje, stare `cdn-lfs-eu-1` zwraca 403), a publiczne lustro
`hf-mirror.com` było wolniejsze. Pomiar z Polski (węzeł Cloudflare WAW): 0,66–0,71 MB/s z Hugging Face.
Pielgrzymi są w Polsce; serwer aplikacji też.

Ograniczenia: bez nowej zależności, CSP `connect-src 'self'` bez zmian, cache modeli w przeglądarce
musi działać offline niezależnie od źródła pobrania, licencje modeli pozwalają na redystrybucję
(Apache-2.0 / MIT).

## Decyzja

Przyjmujemy własne lustro plików modeli pod ścieżką `/models/*` tego samego serwera i wybór źródła
w przeglądarce:

1. **Jedno miejsce:** `infra/models/` — `manifest.txt` (repozytorium i plik na wiersz), `sync.sh`
   (pobiera brakujące pliki, z wznowieniem, przez `.part` i zmianę nazwy), `README.md`, pliki w
   `infra/models/data/` (poza gitem).
2. **Kontener `models`** (obraz `caddy:2.8.4-alpine`, bez budowania) przy starcie uruchamia `sync.sh`:
   pliki już obecne w `data/` są używane od razu, brakujące są dociągane z Hugging Face. Główny Caddy
   serwuje `data/` pod `/models/*` (bez plików `.part`). Wszystko dzieje się samo po
   `docker compose up`.
3. **Ścieżka lustra:** `/models/<repo>/<plik>` odpowiada
   `https://huggingface.co/<repo>/resolve/main/<plik>`; inna rewizja (np. tag `v1.0.0` modelu OCR)
   → `/models/<repo>@<rewizja>/<plik>`. Manifest: `<repo> <plik> [rewizja]`.
4. **Wybór źródła w workerze** przed pierwszym pobraniem: krótki pomiar (zakres 256 KB tego samego
   pliku z lustra i z Hugging Face, limit czasu), wygrywa szybsze działające źródło; przy remisie
   (różnica < 20 %) strefa czasowa `Europe/*` daje pierwszeństwo lustru (serwer jest w Polsce).
5. **Cache bez zmian:** `env.remoteHost` zostaje Hugging Face, więc klucze w Cache Storage to nadal
   adresy HF (offline działa niezależnie od źródła). Podmieniany jest tylko `env.fetch`: adres HF jest
   przepisywany na lustro, a odpowiedź inna niż 2xx z lustra powoduje pobranie z Hugging Face
   (plik spoza manifestu, lustro w trakcie synchronizacji).
6. Dev (`vite`, port 5173): proxy `/models` → `http://localhost:8080`, ta sama ścieżka co produkcja.
7. **Wszystkie modele z sieci** idą przez ten sam mechanizm: Transformers.js (`env.fetch`: tłumacz,
   Whisper, asystent) i OCR (`@llamaindex/liteparse-wasm` pobiera zwykłym `fetch`, więc worker podmienia
   też `globalThis.fetch`; adresy spoza Hugging Face przechodzą bez zmian).
8. **Modele asystenta do wyboru** (`packages/shared/src/localModels.ts`, pole `localModel` w ustawieniach
   w urządzeniu): Mały (Qwen3.5-0.8B, ok. 570 MB), Mały+ (Qwen3-0.6B, ok. 620 MB, domyślny, ten sam co
   weryfikator) i Średni (Bielik-1.5B v3, ok. 1,2 GB, wagi q4 także na WebGPU). Wszystkie Apache-2.0;
   odpowiedzi po polsku sprawdzone na trzech pytaniach. W pamięci jeden model; po pobraniu model jest
   zwalniany i wstaje przy pierwszym pytaniu, po 5 min bezczynności znika (ADR-0064 pkt 2).
   „Usuń pobrany model” (z potwierdzeniem) kasuje z cache tylko pliki wybranego modelu.

## Konsekwencje

### Pozytywne
- Pobieranie z serwera w Polsce zamiast mostu w USA; automatyczny powrót do Hugging Face.
- Pomiar 2026-12-11 (100 MB, 2 próby): Hugging Face 0,9–1,2 MB/s, pierwszy bajt po 0,8–1,1 s; lustro
  lokalne (Caddy) 89–106 MB/s, pierwszy bajt po 0,01–0,02 s. Na serwerze produkcyjnym górną granicą
  jest łącze serwera i telefonu, nie Hugging Face.
- Brak zmiany CSP i kluczy cache; modele pobrane wcześniej z HF nadal działają.

### Negatywne / koszty
- Dysk serwera: kilka GB na modele; ruch wychodzący z serwera rośnie o rozmiar pobrań.
- Manifest trzeba aktualizować przy zmianie modeli (nowy plik → brak w lustrze → pobranie z HF, więc
  pominięcie nie psuje działania, tylko spowalnia).

### Neutralne
- Pliki spoza manifestu idą z Hugging Face jak dotąd.
- Duży model (Bielik-4.5B INT4) odrzucony: eksport onnxruntime-genai (`model.onnx.data`) nie wczytuje się
  w Transformers.js. Phi-4-mini (format genai, ~5 GB) i LFM3-1.7B (licencja `lfm1.0` spoza ADR-0064)
  też odpadły.
- Cache przeglądarki w trybie incognito (i w osadzonych podglądach) nie zapisuje wpisu od ok. 400 MB:
  tam model pobiera się, ale nie zostaje offline. Zwykły profil Chrome zapisuje 1,2 GB bez błędu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wybór spośród serwerów Hugging Face | Dla plików Xet jest tylko most w USA; brak wariantu EU. |
| `hf-mirror.com` | Lustro w Chinach, wolniejsze w pomiarze; obca domena w CSP. |
| Cloudflare R2 | Dodatkowe konto, sekrety i domena w CSP; własny serwer wystarcza i jest w Polsce. |
| Zmiana `env.remoteHost` na lustro | Zmienia klucze cache — model pobrany z jednego źródła nie działałby offline po zmianie źródła. |

## Powiązane

- Instrukcja: [`infra/models/README.md`](../../infra/models/README.md)
