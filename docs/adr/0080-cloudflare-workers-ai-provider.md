# ADR-0080: Opcjonalny provider Cloudflare Workers AI (proxy serwerowe, klucz tylko po stronie serwera)

- **Status:** Zastąpiony przez ADR-0125
- **Data:** 2026-12-13
- **Decydenci:** zespół techniczny na zlecenie właściciela produktu
- **Dotyczy:** issues [#481](https://github.com/pasjonatprogramowania/ordynariat-app/issues/481), [#482](https://github.com/pasjonatprogramowania/ordynariat-app/issues/482), [#468](https://github.com/pasjonatprogramowania/ordynariat-app/issues/468), [#467](https://github.com/pasjonatprogramowania/ordynariat-app/issues/467), [#486](https://github.com/pasjonatprogramowania/ordynariat-app/issues/486), [ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md), [ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md)

## Kontekst

Aplikacja pielgrzyma udostępnia asystenta AI ([ADR-0064](0064-asystent-ai-lokalny-model-openrouter-rag.md)), tłumacza dokumentów (ADR-0059) oraz tłumaczenie mszy na żywo ([ADR-0070](0070-tlumaczenie-mszy-na-zywo-offline.md)). Domyślne modele lokalne ONNX w przeglądarce działają offline, jednak na starszych telefonach lub urządzeniach bez WebGPU mogą być zbyt wolne albo przekraczać dostępną pamięć RAM.

Potrzebujemy opcjonalnego dostawcy chmurowego **Cloudflare Workers AI** obok istniejących trybów (lokalne modele ONNX oraz OpenRouter z kluczem użytkownika). Warunki brzegowe:

1. **Zero klucza Cloudflare w kliencie:** token API oraz Account ID nigdy nie trafiają do bundla SPA, `VITE_*`, `localStorage` ani odpowiedzi HTTP widocznych dla przeglądarki.
2. **Kontrola dostępu i audyt:** podgląd (maskowany) i zmiana klucza wyłącznie dla roli `admin` / superadmina; wywołania AI wyłącznie dla zalogowanych użytkowników (gość otrzymuje `401`).
3. **RODO / ZDR:** treść opuszcza urządzenie tylko po jawnej zgodzie użytkownika; Cloudflare deklaruje Zero Data Retention (ZDR) dla standardowych wywołań Workers AI oraz brak trenowania modeli na danych użytkownika.
4. **Budżet planu darmowego:** 10 000 Neuronów/dzień na konto; po wyczerpaniu limitu lub w trybie offline aplikacja przechodzi na czytelny fallback do trybu lokalnego lub OpenRoutera.
5. **Transkrypcja mszy i dokumentów (#486):** oprócz wyboru rozmiaru lokalnego Whisper (`base`, `small`, `medium`), dla zalogowanych użytkowników online przy skonfigurowanym Cloudflare chmura staje się domyślnym trybem z możliwością przełączenia na tryb lokalny i automatycznym fallbackiem przy błędzie `429` lub braku sieci.

## Decyzja

Przyjmujemy architekturę dwuwarstwową z proxy po stronie serwera PocketBase oraz opcjonalnym Workerem `infra/cloudflare/ai-proxy`:

1. **Przechowywanie i szyfrowanie klucza po stronie serwera (#482):**
   - Kolekcja `ai_provider_settings` z regułami `listRule: null`, `viewRule: null`, `createRule: null`, `updateRule: null`, `deleteRule: null` (pełna odmowa dostępu z REST API klienta).
   - Token `CLOUDFLARE_API_TOKEN` zapisany w panelu admina jest szyfrowany at-rest przez PocketBase (`$security.encrypt`/`$security.decrypt`, AES-256-GCM z kluczem wyprowadzonym z `AI_SETTINGS_ENCRYPTION_KEY`) i nigdy nie wraca w postaci jawnej w żadnej odpowiedzi API (jedynie maska, np. `cf_***1234`, i źródło: baza lub zmienna środowiskowa).
   - Gdy baza nie ma zapisanego klucza, hook korzysta awaryjnie ze zmiennych serwerowych `CLOUDFLARE_ACCOUNT_ID` i `CLOUDFLARE_API_TOKEN`.
   - Każda zmiana konfiguracji przez administratora zapisuje wpis audytowy w `access_logs` (`action: 'update_cloudflare_ai_config'`) bez wartości tokenu.

2. **Endpointy proxy w PocketBase (`apps/api/hooks/cloudflareAi.pb.js`):**
   - `GET /api/ordynariat/admin/cloudflare-ai` oraz `PUT /api/ordynariat/admin/cloudflare-ai`: wyłącznie rola `admin` lub `is_superadmin = true` (gość `401`, pielgrzym/opiekun `403`).
   - `GET /api/ordynariat/ai/cloudflare/status`: zalogowany użytkownik (`401` dla gościa); zwraca wyłącznie `{ configured, enabled, chatModel, sttModel, ocrModel }` bez Account ID i bez klucza.
   - `POST /api/ordynariat/ai/cloudflare/chat`, `/transcribe`, `/ocr`: zalogowany użytkownik (`401` dla gościa), per-user rate limit, przycinanie historii czatu do maks. 6 wiadomości, limit `max_tokens <= 1024`, brak logowania promptów, audio i obrazów.
   - Domyślne modele: czat/OCR `@cf/google/gemma-4-26b-a4b-it` (fallback `@cf/meta/llama-3.1-8b-instruct-fp8-fast` dla czatu i `@cf/meta/llama-3.2-11b-vision-instruct` dla OCR), STT `@cf/openai/whisper-large-v3-turbo`.
   - Host API Cloudflare w produkcji jest przypięty na stałe do `https://api.cloudflare.com/client/v4` (ochrona przed SSRF); nadpisanie do testów lokalnych dozwolone tylko w `APP_ENV` z allowlisty (`development`, `local`, `test`).

3. **Opcjonalny Worker brzegowy (`infra/cloudflare/ai-proxy/`):**
   - Lekki Cloudflare Worker z bindingiem `[ai]` (`AI.run`), weryfikujący token PocketBase przez `POST ${PB_URL}/api/collections/users/auth-refresh`, z kontrolą `ALLOWED_ORIGIN`, limitem zapytań i obsługą `/chat`, `/transcribe`, `/ocr` bez logowania treści.

4. **Aplikacja pielgrzyma (`apps/web`) i panel (`apps/admin`):**
   - **Panel admina:** karta konfiguracji Cloudflare w widoku Ustawień, widoczna wyłącznie dla `admin`/`superadmin`.
   - **Asystent:** tryb domyślny to nadal `local`; użytkownik może wybrać `cloudflare` (po zalogowaniu i akceptacji zgody ZDR/no-training) lub `openrouter`.
   - **Msza na żywo i Tłumacz dokumentów (#486):** dodajemy wybór rozmiaru lokalnego modelu Whisper (`base`, `small`, `medium` z ostrzeżeniem o RAM/WebGPU i bez pobierania przy starcie) oraz tryb `cloudflare`, który dla zalogowanych użytkowników online przy włączonej konfiguracji serwerowej jest domyślnym wyborem (z jawną informacją o chmurze, ZDR i wymaganą zgodą); goście i tryb offline działają lokalnie, a błąd `429` lub utrata sieci przełącza użytkownika z powrotem na tryb lokalny.

5. **Rotacja klucza i procedura wycieku:**
   - Rotacja odbywa się przez panel admina lub wymianę `CLOUDFLARE_API_TOKEN` w `.env` i unieważnienie starego tokenu w panelu Cloudflare (`docs/architecture/sekrety.md` § 4.14). W razie podejrzenia wycieku token należy natychmiast unieważnić w Cloudflare Dashboard, wyłączyć providera w panelu admina i odnotować zdarzenie w `docs/architecture/incydenty.md`.

## Konsekwencje

### Pozytywne
- Brak jakiegokolwiek sekretu Cloudflare po stronie przeglądarki lub bundla aplikacji.
- Starsze telefony zyskują szybki, opcjonalny fallback chmurowy bez rezygnacji z trybu offline-first i OpenRoutera.
- Jednolita autoryzacja PocketBase oraz kontrola budżetu 10 000 Neuronów/dzień po stronie serwera.

### Negatywne / koszty
- Korzystanie z Cloudflare wymaga połączenia z internetem, aktywnego konta (OTP) i akceptacji zgody na przetwarzanie w chmurze; przed wdrożeniem produkcyjnym administrator danych musi potwierdzić umowę powierzenia (DPA) z Cloudflare.
- Limit 10 000 Neuronów/dzień jest wspólny dla całego konta Cloudflare.

### Neutralne
- Dotychczasowe tryby `local` (ONNX w przeglądarce) oraz `openrouter` (klucz użytkownika w urządzeniu) pozostają bez zmian.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Bezpośrednie wywołania Cloudflare API z przeglądarki z tokenem w `VITE_*` lub `localStorage` | Ujawnia token API każdemu użytkownikowi i łamie wymagania bezpieczeństwa (#482). |
| Przechowywanie klucza wyłącznie w `.env` bez panelu administratora | Wymaga restartu kontenera i dostępu SSH przy każdej rotacji lub zmianie modelu (#482). |
| Usunięcie lokalnych modeli ONNX i pełne przejście na chmurę | Złamanie wymagania offline-first dla pielgrzymek w terenie bez zasięgu. |

## Powiązane

- Issues: [#481](https://github.com/pasjonatprogramowania/ordynariat-app/issues/481), [#482](https://github.com/pasjonatprogramowania/ordynariat-app/issues/482), [#468](https://github.com/pasjonatprogramowania/ordynariat-app/issues/468), [#467](https://github.com/pasjonatprogramowania/ordynariat-app/issues/467), [#486](https://github.com/pasjonatprogramowania/ordynariat-app/issues/486)
- Dokumentacja: `docs/architecture/model-danych.md`, `docs/architecture/rodo.md`, `docs/architecture/sekrety.md`
