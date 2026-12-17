# ADR-0098: Lustro modeli na Cloudflare R2 i fallback inferencji Workers AI

- **Status:** Zatwierdzony (zaakceptowany przez właściciela 2026-12-15)
- **Data:** 2026-12-15
- **Decydenci:** właściciel repozytorium (decyzja 2026-12-15)
- **Dotyczy:** [#466](https://github.com/pasjonatprogramowania/ordynariat-app/issues/466), [#459](https://github.com/pasjonatprogramowania/ordynariat-app/issues/459), [ADR-0080](0080-cloudflare-workers-ai-provider.md), [ADR-0082](0082-lustro-modeli-i-wybor-zrodla.md), `packages/shared/src/modelMirror.ts`, `packages/shared/src/assistantFallback.ts`, `infra/scripts/sync-models-r2.mjs`, `apps/api/hooks/cloudflareAi.pb.js`

## Kontekst

Pliki modeli (tłumacz, msza na żywo, asystent, OCR) są dziś serwowane z własnego serwera pod
`/models/*` (ADR-0082), a przeglądarka wybiera szybsze źródło między tym lustrem i Hugging Face.
Lustro ma **4,13 GB / 39 plików** (`infra/models/manifest.txt`). Ruch wychodzący z serwera rośnie
o każdy pełny model pobierany przez telefon, a serwer jest w jednej lokalizacji.

Drugi problem: na starszym telefonie, bez WebGPU albo z małą pamięcią lokalny model ONNX jest
zbyt wolny lub się nie mieści. Cloudflare Workers AI ma dziś serwerowe proxy i konfigurację w
panelu admina (ADR-0080: `cloudflareAi.pb.js`, trasy `/api/ordynariat/ai/cloudflare/chat`,
`/transcribe`, `/ocr`, `/status`), ale asystent nie korzysta z niego automatycznie, gdy model
lokalny jest za słaby.

Ograniczenia z issue #466:

- **R2 = pliki:** darmowy plan ma **10 GB-month, 1 mln operacji Class A, 10 mln Class B, egress
  darmowy**. Po free: storage **$0,0185/GB-month** (od 2027; obecnie $0,015), Class A
  **$4,50/mln**, Class B **$0,36/mln**.
- **Cache CDN Free ma limit 512 MB na plik.** Standard (ok. 570 MB), Mały (ok. 1,03 GB) i Średni
  (ok. 1,17 GB) nie zmieszczą się w cache brzegu — R2 nadal je serwuje, ale bez cache edge.
- **Workers AI = inferencja:** darmowe **10 000 Neuronów/dzień** (reset 00:00 UTC, wspólne dla
  całego konta), potem **$0,011/1k Neuronów**, rate limit 300–3000 req/min. Szacunki z issue:
  Llama 3.2 1B ~548 tys. tokenów wyjścia/dzień, m2m100 1.2B ~322 tys. tokenów/dzień, Whisper
  ~4 h audio/dzień. Dostępne są m2m100-1.2b, Whisper, Llama 3.1/3.2, Qwen3 30B (deprecated),
  Gemma 3 12B; **brak Bielika, Qwen3.5-0.8B i OCRia**; część modeli jest wycofywana 20.11.2026.
- Cloudflare deklaruje Zero Data Retention i brak trenowania na danych użytkownika, ale treść
  opuszcza urządzenie, wymaga sieci i nie działa offline. Przed produkcją wymagane DPA/SCC.
- Brak nowych tras API i brak kluczy Cloudflare w kliencie.

## Decyzja

Przyjmujemy **oba** rozwiązania jednocześnie (decyzja właściciela 2026-12-15): R2 jako
zewnętrzne lustro plików modeli i Workers AI jako **fallback inferencji**, gdy lokalny model jest
niedostępny lub za słaby. Treść może opuszczać telefon do Cloudflare — najpierw działająca
funkcja, bezpieczeństwo i zgoda mogą zostać zaostrzone później.

1. **Źródło plików modeli (`VITE_MODEL_MIRROR_URL`):**
   - Przeglądarka używa adresu z `VITE_MODEL_MIRROR_URL` (np. `https://models.example.org` z
     custom domain R2), jeśli zmienna jest ustawiona; pusta lub niepoprawna wraca do
     dotychczasowego `<origin>/models` (ADR-0082). Funkcja wyboru:
     `resolveModelMirrorBase` w `packages/shared/src/modelMirror.ts`.
   - Klucze obiektów w R2 odpowiadają ścieżkom lustra: `<repo>/<plik>`, a dla innej rewizji
     `<repo>@<rewizja>/<plik>`. Manifest i skrypt pobierania z HF zostają bez zmian.
   - Bucket R2 jest wystawiony przez **custom domain** (`r2.dev` tylko do testów), z CORS
     dopuszczającym origin aplikacji, metodami `GET`/`HEAD`, nagłówkiem `Range` i
     nagłówkami odpowiedzi `Content-Range`/`Accept-Ranges`/`Content-Length`/`ETag`.
   - Pliki są wgrywane z `Cache-Control: public, max-age=31536000, immutable`. Małe pliki
     (config, tokenizer, pliki pomiaru) korzystają z cache CDN; pliki > 512 MB są serwowane
     bezpośrednio z R2 bez cache edge (egress nadal darmowy).
   - Skrypt `infra/scripts/sync-models-r2.mjs` wgrywa obecne lustro przez
     `wrangler r2 object put ... --remote --content-type ... --cache-control ...` (kolejno pliki
     z manifestu; pomija brakujące lokalnie). Instrukcja i wymagania: `docs/architecture/operacje.md`.
     Skrypt nie przechowuje tokenów i nie jest uruchamiany automatycznie.
   - Gdy `VITE_MODEL_MIRROR_URL` jest ustawiona, build wstrzykuje jej origin do `connect-src`
     CSP (meta w aplikacji i nagłówek Caddy przez `MODEL_MIRROR_ORIGIN`). Bez zmiennej CSP
     zostaje bez zmian.
   - Pozostaje automatyczny wybór szybszego źródła i powrót do Hugging Face przy błędzie
     (ADR-0082); klucze Cache Storage nadal są adresami HF.

2. **Fallback inferencji asystenta do Workers AI:**
   - Decyzja jest czystą funkcją `decideAssistantFallback` (`packages/shared/src/assistantFallback.ts`):
     - lokalny model wspierany, bez `low-memory` i `no-webgpu` z `assessModelCompatibility`
       → **lokalny** (także wtedy, gdy chmura jest włączona);
     - `low-memory` / `no-webgpu` / model wymagający niedostępnego WebGPU → **chmura**, ale
       tylko gdy Cloudflare jest włączone w panelu admina, użytkownik jest zalogowany i online;
     - chmura wyłączona w ustawieniach admina → zostajemy lokalnie i pokazujemy komunikat;
       brak sieci lub logowania → również komunikat zamiast wysyłki.
   - Klient asystenta używa istniejących tras proxy PocketBase z ADR-0080
     (`GET /api/ordynariat/ai/cloudflare/status`, `POST .../chat`) przez
     `CloudflareAiRepository` i `createCloudflareProvider`. Nie dodajemy nowych tras ani
     nie duplikujemy hooks. Klucz i Account ID nadal są wyłącznie po stronie serwera.
   - Gdy fallback jest aktywny, UI pokazuje stały baner: odpowiedź pochodzi z chmury Cloudflare
     Workers AI, a treść pytania opuszcza telefon. Automatyczny fallback nie wymaga osobnego
     kliknięcia zgody (świadoma decyzja właściciela 2026-12-15); jawny tryb „Cloudflare AI”
     w menu nadal wymaga zgody ZDR. Zaostrzenie zgody dla fallbacku to późniejszy krok.
   - Tłumacz dokumentów i msza na żywo mają już wybór/fallback Cloudflare z #486
     (`resolveTranscriptionProvider`, `useLocalTranslator`, `useLiveTranslation`) i pozostają
     bez zmian; nie dublujemy routingu.

3. **Przepływ danych — co opuszcza telefon:**
   - **Pobieranie modeli z R2:** wyłącznie żądania HTTP `GET`/`HEAD`/`Range` po pliki modeli
     (`<repo>/<plik>`), nagłówki przeglądarki i typowe metadane CDN (IP, User-Agent, Origin).
     Brak treści rozmów, dokumentów i danych osobowych.
   - **Workers AI (jawny tryb chmurowy lub automatyczny fallback):** do proxy PocketBase trafia
     token sesji (nie klucz Cloudflare) oraz: historia czatu przycięta do komunikatu systemowego
     i 6 ostatnich wiadomości (`max_tokens` ≤ 1024), tekst lub obraz OCR w base64, albo krótki
     segment audio w base64 z kodami języków. Serwer nie loguje promptów, audio ani obrazów
     i przekazuje je do Cloudflare Workers AI. Lokalna historia rozmowy zostaje w urządzeniu
     (poza wysłanym kontekstem); brak sieci = brak fallbacku, model lokalny nadal działa offline.
   - **RODO:** Cloudflare przetwarza dane poza EOG; wymagane DPA/SCC przed produkcją
     (`docs/architecture/rodo.md`, ADR-0080). Cloudflare deklaruje ZDR i brak treningu na danych.

4. **Koszty i limity dla realnego ruchu (szacunek z issue #466):**

| Scenariusz | R2 (Class B / storage / egress) | Workers AI (Neurony/dzień) | Wynik |
| --- | --- | --- | --- |
| 1 000 użytkowników × 1 model (8 plików, ~620 MB) / mies. | 8 tys. Class B (0,08% z 10 mln), 4,13 GB storage (< 10 GB), 620 GB egress | 1 fallback/dzień × 200 tokenów = 200 tys. tokenów/dzień (< ~548 tys. dla Llama 3.2 1B) | w darmowych limitach |
| 10 000 użytkowników × 1 model / mies. | 80 tys. Class B (0,8%), 4,13 GB storage, 6,2 TB egress (darmowy) | 2 mln tokenów/dzień (~3,6× ponad szacunek free) | R2 w free; Workers AI po wyczerpaniu 10 tys. Neuronów/dzień płatne $0,011/1k Neuronów |
| 256 tys. pełnych pobrań mirrora / mies. (39 plików) | 10 mln Class B = limit free; egress darmowy | — | granica free R2 (z 4 połączeniami wllama ok. 64 tys. pełnych pobrań/mies.) |
| 1 000 użytkowników × 1 min audio/dzień (Whisper) | — | ~16,7 h audio/dzień vs ~4 h/dzień w free | wymaga płatnego pakietu lub ograniczenia do trybu lokalnego |
| 1 000 użytkowników × 500 tokenów tłumaczenia/dzień (m2m100) | — | 500 tys. tokenów/dzień vs ~322 tys./dzień w free | częściowo ponad free; monitorować zużycie |

Wartości tokenów to szacunki z issue, nie pomiar; rzeczywiste zużycie zależy od długości
odpowiedzi i modelu. Limit 10 tys. Neuronów/dzień jest wspólny dla całego konta Cloudflare,
dlatego lokalny model pozostaje podstawą, a chmura jest fallbackiem i trybem opcjonalnym.

## Konsekwencje

### Pozytywne
- Pliki modeli mogą iść z sieci Cloudflare (custom domain, egress darmowy), odciążając łącze
  serwera; duże pliki nadal pobierają się z R2 nawet bez cache edge.
- Użytkownicy bez WebGPU / z małą pamięcią dostają odpowiedź asystenta zamiast błędu lub
  zawieszenia lokalnego modelu, z jasnym komunikatem, że odpowiedź przyszła z chmury.
- Zero nowych sekretów w kliencie i zero duplikacji tras — wykorzystujemy proxy z ADR-0080.
- Brak zmian zachowania przy pustej `VITE_MODEL_MIRROR_URL`: nadal działa `/models` + HF.

### Negatywne / koszty
- R2 wymaga konta Cloudflare, custom domain, konfiguracji CORS i ręcznego wgrywania po zmianie
  manifestu (`sync-models-r2.mjs`); pliki > 512 MB nie korzystają z cache CDN.
- Workers AI ma wspólny limit 10 tys. Neuronów/dzień na konto i koszt $0,011/1k Neuronów po
  przekroczeniu; brak Bielika, Qwen3.5-0.8B i OCRia wśród dostępnych modeli.
- Treść pytania opuszcza telefon przy automatycznym fallbacku (z widocznym banerem), bez
  osobnej zgody użytkownika — dług techniczny do zaostrzenia; wymagane DPA/SCC z Cloudflare.
- Fallback wymaga logowania i sieci; gość lub tryb offline dostaje komunikat i lokalny model.

### Neutralne
- Model lokalny pozostaje domyślny i jedyny działający offline.
- Rewizje plików i format manifestu bez zmian; klucze cache w przeglądarce nadal wskazują HF.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić tylko własne lustro `/models` (ADR-0082) | Egress i łącze serwera rosną z każdym pobraniem modelu; R2 daje darmowy egress i sieć Cloudflare. |
| R2 jako jedyne źródło, bez Hugging Face | Awaria lub brak pliku w R2 odcinałaby pobieranie; dotychczasowy wybór źródła i fallback HF zostają. |
| Workers AI jako domyślny model asystenta | Brak offline, brak Bielika/Qwen3.5-0.8B/OCRiA, wspólny limit konta i treść opuszczająca urządzenie; lokalny model musi zostać podstawą. |
| Tylko jawny tryb Cloudflare bez automatycznego fallbacku | Na słabym telefonie użytkownik utyka na niedziałającym modelu lokalnym; właściciel zdecydował o automatycznym fallbacku z widocznym banerem. |
| Bezpośrednie wywołanie Cloudflare z przeglądarki z tokenem w `VITE_*` | Ujawnia klucz API i łamie ADR-0080; zostaje proxy PocketBase. |
| Nowe osobne trasy API dla fallbacku | Duplikacja `cloudflareAi.pb.js`, ryzyko rozjazdu limitów i audytu; używamy istniejących tras. |

## Powiązane

- Instrukcja wdrożenia: [`docs/architecture/operacje.md`](../architecture/operacje.md) (sekcja o R2)
- Skrypt: [`infra/scripts/sync-models-r2.mjs`](../../infra/scripts/sync-models-r2.mjs)
- RODO: [`docs/architecture/rodo.md`](../architecture/rodo.md)
