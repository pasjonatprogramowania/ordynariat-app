# Recon 04 — Wybór backendu: PocketBase vs Supabase (self-hosted, Docker)

- **Data analizy:** 2026-10-11 · **Charakter:** READ-ONLY (jedyny zapis to ten plik).
- **Zakres:** platforma backendu dla monorepo: `apps/api`, `apps/web`, `apps/admin`, `infra/docker`, `infra/caddy`.
- **Powiązania w repo:** [ADR-0002](../adr/0002-backend-pocketbase.md) (PocketBase), [ADR-0003](../adr/0003-auth-email-otp.md) (OTP bez haseł), [ADR-0009](../adr/0009-cicd-github-actions.md) (compose + Caddy), `.env.example`, `package.json` (workspaces: `apps/web`, `apps/admin`, `packages/*`).
- **Uwaga o ścieżkach:** w trakcie analizy repozytorium zostało zrestrukturyzowane — prototyp `pielgrzym-vue/` przeniesiono do `legacy/pielgrzym-vue/`. Cytaty odnoszą się do stanu po restrukturyzacji.
- **Werdykt:** **PocketBase** (potwierdza ADR-0002). W §2.1 i §6 wskazano korekty, które trzeba domknąć **przed** implementacją OTP.

---

## 1. Metoda

Fakty weryfikowane wyłącznie u źródła: oficjalna dokumentacja, kod źródłowy przypiętej wersji PocketBase (`v0.40.5`) i Supabase (`master`), manifesty wdrożeniowe z repozytoriów. Data sprawdzenia: **2026-10-11**, o ile nie podano inaczej. Numeracja [S#] → §7.

| # | Źródło | Co z niego wzięto |
| --- | --- | --- |
| S1 | github.com/pocketbase/pocketbase/releases.atom | wersja bieżąca **v0.40.5**, data wydania **2026-10-08**; równoległa gałąź 0.22.x (2026-09-12) |
| S2 | pocketbase.io/docs/authentication/ (nagłówek strony: v0.40.5) | tryby auth, sekcja „Authenticate with OTP”, ostrzeżenie o sile OTP, placeholdery {OTP}/{OTP_ID} |
| S3 | raw.githubusercontent.com/…/v0.40.5/apis/record_auth.go | trasy `POST /api/collections/{c}/request-otp`, `POST …/auth-with-otp`; rate-limit middleware per trasa |
| S4 | …/v0.40.5/apis/record_auth_otp_request.go | generacja kodu (`OTP.Length`), rekord `_otps` zapisywany w bazie, **wysyłka asynchroniczna** (FireAndForget), dummy 200 + losowe `otpId` dla nieistniejącego adresu, limit 10 świeżych kodów |
| S5 | …/v0.40.5/apis/record_auth_with_otp.go | walidacja `otpId`+`password`, TTL z `collection.OTP.Duration`, **5 prób / 180 s** (hardcoded), kasowanie kodu po sukcesie, auto-verify e-maila, `SetRandomPassword()` |
| S6 | …/v0.40.5/core/collection_model_auth_options.go | `OTPConfig{Enabled, Duration[s], Length, EmailTemplate}`; walidacja Duration 10..86400, Length ≥ 4; **domyślnie Duration=180 s, Length=8**; `AuthToken.Duration=432000 (5 dni)`; `PasswordAuth.Enabled=true` domyślnie |
| S7 | …/v0.40.5/core/otp_model.go | OTP żyje w kolekcji systemowej `_otps`, `HasExpired()`; cron `__pbOTPCleanup__` „0 * * * *” kasuje wygasłe |
| S8 | …/v0.40.5/core/settings_model.go | **rate limiter domyślnie WYŁĄCZONY**; reguły domyślne: `*:auth` 2/3 s, `*:create` 20/5 s, `/api/batch` 3/1 s, `/api/` 300/10 s |
| S9 | …/v0.40.5/apis/middlewares_rate_limit.go | klucz limitera = `e.RealIP()` (limity **per IP**, nie per e-mail); etykiety reguł = `METHOD /ścieżka` |
| S10 | …/v0.40.5/apis/health.go | `GET /api/health` → 200 (podstawa healthchecka Dockera) |
| S11 | …/v0.40.5/apis/base.go | rejestracja API: records, auth, backups, realtime, files, health, batch, logs; `apis.Static(fsys, indexFallback)` do serwowania SPA |
| S12 | …/v0.40.5/plugins/jsvm/internal/types/generated/types.d.ts | hooki JS: `onRecordRequestOTPRequest`, `onRecordAuthWithOTPRequest`, `onMailerRecordOTPSend` |
| S13 | …/v0.40.5/LICENSE.md | licencja **MIT** |
| S14 | raw.githubusercontent.com/pocketbase/js-sdk/master/README.md | SDK JS: CRUD, `subscribe()` (realtime), event-source polyfill dla Node |
| S15 | pocketbase.io/docs/api-rules-and-filters/ | reguły per akcja (list/view/create/update/delete), `@request.auth.*`, operator `?=` (any/at-least-one), zagnieżdżone relacje i back-relations |
| S16 | pocketbase.io/docs/collections/ | typy kolekcji (Base/View/Auth), wiele kolekcji auth (role), wzorce kontroli dostępu, zarządzanie z Dashboardu/API/migracji |
| S17 | pocketbase.io/docs/working-with-relations/ | relacje + `?expand=…` (rozwijanie w jednym żądaniu, respektuje View rule) |
| S18 | pocketbase.io/docs/api-realtime/ | realtime przez **SSE**; subskrypcja rekordu/kolekcji; dostęp wg View/List rule |
| S19 | pocketbase.io/docs/files-handling/ | upload plików, miniatury `?thumb=WxH`, ochrona plików |
| S20 | pocketbase.io/docs/js-migrations/ | migracje w `pb_migrations`, `migrate up`, **automigrate** (zmiana w Dashboardzie → plik migracji), migracje w git |
| S21 | pocketbase.io/docs/going-to-production/ | brak oficjalnego obrazu Docker + przykładowy Dockerfile (ARG PB_VERSION=0.40.5, wolumen `/pb/pb_data`, port 8080), backup w Dashboardzie/API + kopia `pb_data`, S3, lista dostawców SMTP, rate limiter, `--encryptionEnv` (szyfrowanie ustawień) |
| S22 | pocketbase.io/faq | skala: **tylko pionowa, jeden serwer**; „small and midsize”; przykład 4 USD Hetzner CAX11 (2 vCPU/4 GB); SQLite WAL, brak innej bazy; Litestream jako DR; brak cloud functions |
| S23 | github.com/muchobien/pocketbase-docker (README) | nieoficjalny obraz `ghcr.io/muchobien/pocketbase:latest`, port 8090, wolumen `/pb_data`, `PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD` |
| S24 | supabase.com/docs/guides/self-hosting/docker(.md) | 13 usług, wymagania: **RAM 4 GB min / 8 GB+ zalecane, 2 vCPU / 4+, dysk 40 GB SSD**; „compatibility is not guaranteed” przy mieszaniu tagów; aktualizacje: miesięczne snapshoty + `update.sh` (three-way merge); Studio pod **HTTP basic auth** (DASHBOARD_PASSWORD); `sh run.sh start` = `docker compose up -d --wait`; **brak sekcji o backupie** |
| S25 | supabase.com/docs/guides/self-hosting/ | „you are responsible for”: provisioning, hardening, **Postgres maintenance**, HA/skalowanie, **backupy i DR**, monitoring; CLI-stack ≠ self-hosting produkcyjny |
| S26 | raw.githubusercontent.com/supabase/supabase/master/docker/docker-compose.yml | 13 usług: studio, api-gw (Envoy), auth (GoTrue v2.196.0), rest (PostgREST v14.17), realtime, storage, imgproxy, meta, functions, db (Postgres 17.6.1.136), supavisor, db-config, deno-cache; 10 healthchecków |
| S27 | docs/guides/auth/auth-email-passwordless(.md) | OTP = **kod 6-cyfrowy**; `signInWithOtp` + `verifyOtp({type:'email'})`; auto-rejestracja (`shouldCreateUser`); 1 żądanie/60 s; ważność domyślnie 1 h; wymaga zmiany szablonu Magic Link na `{{ .Token }}` |
| S28 | docs/guides/auth/auth-smtp(.md) | produkcyjnie **własny SMTP obowiązkowy**; domyślny SMTP tylko do adresów zespołu i 2 wiadomości/h |
| S29 | docs/guides/database/postgres/row-level-security(.md) | RLS + grants; ostrzeżenie: tabela w wystawionym schemacie bez RLS jest czytelna/zapisywalna |
| S30 | …/supabase/master/LICENSE | licencja repo **Apache-2.0** |
| S31 | docs/guides/self-hosting/self-hosted-proxy-https(.md) | reverse proxy: Caddy („zero-config TLS”) lub Nginx+LE; wymagania: proxy na api-gw :8000, WebSocket, nagłówki X-Forwarded, URL-e w `.env` |
| S32 | raw.githubusercontent.com/supabase/auth/master/internal/conf/configuration.go + example.env | `GOTRUE_MAILER_OTP_EXP`, `GOTRUE_MAILER_OTP_LENGTH`, `GOTRUE_SMTP_*`, `GOTRUE_EXTERNAL_EMAIL_ENABLED`, `GOTRUE_MAILER_AUTOCONFIRM` |
| S33 | …/supabase/auth/master/internal/models/user.go | tokeny OTP/magic-link trzymane w Postgres (`confirmation_token`/`recovery_token`), nie w pamięci procesu |
| S34 | raw.githubusercontent.com/directus/directus/main/license | **Monospace Sustainable Core License 1.0 (MSCL-1.0-GPL)** — licencja nie-OSI, „Permitted Purpose” |
| S35 | raw.githubusercontent.com/appwrite/appwrite/master/LICENSE + appwrite.io/docs/products/auth/email-otp | BSD-3-Clause; natywne „Email OTP” w dokumentacji |
| S36 | caddyserver.com/docs/automatic-https | Caddy: automatyczny HTTPS (ACME) |
| S37 | Repo: `docs/adr/0002-…`, `docs/adr/0003-…`, `docs/adr/0009-…`, `.env.example` (`PB_VERSION=0.30.0`, `PB_PORT=8090`), `package.json` | wymagania i założenia, do których porównuję platformy |

**Czego nie udało się zweryfikować (jawne luki):**
1. **GitHub API niedostępny w sandbocie** (HTTP 504/„Unicorn”) → nie sprawdziłem daty wydania każdej wersji ani listy tagów obrazów; daty PocketBase pochodzą z kanału Atom [S1].
2. **NocoDB** — plik LICENSE zwraca 404 w sandbocie; licencji **nie zweryfikowano** (nie wpływa na werdykt).
3. **Procedura backupu self-hosted Supabase** — w oficjalnym przewodniku [S24] nie ma sekcji backupu; jest tylko ogólna odpowiedzialność [S25]. **Nie zweryfikowano** istnienia oficjalnej procedury (poza `pg_dump`/snapshotem wolumenu).
4. **Zachowanie HTTP `request-otp` dla nieistniejącego adresu** — kod zapisuje 200 z losowym `otpId`, a następnie zwraca błąd [S4, l.51–58]; czy klient zawsze dostaje 200 (a nie 400 po „superfluous WriteHeader”) — **wymaga testu integracyjnego**, nie da się rozstrzygnąć z kodu.
5. Konkretny **tag obrazu Caddy** i digest obrazu PocketBase — do przypięcia w zadaniu implementacyjnym.
6. **Zachowanie hooka JS przy pomocy API zamiast SMTP** (`onMailerRecordOTPSend` + `$http.send`) — [wnioskowane] z listy hooków [S12] i semantyki `e.next()`; nie znalazłem oficjalnego przykładu „własny mailer w JS”.

---

## 2. Tabela wymagań

Legenda: **TAK** = wsparcie natywne, **CZĘŚCIOWO** = wymaga konfiguracji/hooka/własnego kodu, **NIE** = brak.

| # | Wymaganie | PocketBase (v0.40.5) | Supabase (self-hosted) |
| --- | --- | --- | --- |
| 1 | Self-hosted na Dockerze, jedno polecenie, mały VPS | **TAK** — 1 proces + wolumen; własny Dockerfile z binarki (3 linie, `ARG PB_VERSION`) [S21] albo gotowy obraz społecznościowy [S23]; `docker compose up -d`. Ślad: FAQ podaje 2 vCPU/4 GB dla tysięcy req/s + realtime [S22] | **CZĘŚCIOWO** — 13 usług [S26], `sh run.sh start` = `docker compose up -d --wait` [S24]; **minimum 4 GB RAM, 8 GB+ zalecane, 2 vCPU/4+, 40 GB SSD** [S24]. Na VPS 2 GB ryzyko OOM |
| 2 | Multi-pielgrzymkowość + kontrola dostępu per rekord | **TAK** — reguły per akcja na kolekcję [S15]; `?=` (any-of) + relacje zagnieżdżone i back-relations → `uczestnicy.pielgrzymka.memberships.user ?= @request.auth.id` [S15]; role = pole lub osobna kolekcja auth [S16] | **TAK (ale kosztowne)** — RLS w Postgresie wyraża dowolną logikę [S29], ale: trzeba samodzielnie pisać policies **i** pilnować grants („adding policies doesn't take those grants back”) [S29] |
| 3 | OTP e-mail: 6 cyfr, bez haseł i resetu, kod trzymany tak, by nie wygasł | **TAK** — wbudowane `request-otp`/`auth-with-otp` [S3]; `otp.length` (min 4 → ustawiamy 6), `otp.duration` do 86400 s [S6]; kod w bazie `_otps` + cron czyszczący [S4, S7] → przeżywa restart i wolną wysyłkę; po sukcesie kasowany [S5]; kolekcja bez logowania hasłem (PasswordAuth.Enabled=false) [S6] | **TAK** — `signInWithOtp` + `verifyOtp` (kod 6-cyfrowy) [S27]; token w Postgresie (`confirmation_token`/`recovery_token`) [S33]; ważność domyślnie 1 h, konfigurowalna [S27]; hasła można wyłączyć (`GOTRUE_EXTERNAL_EMAIL_ENABLED`) [S32] |
| 4 | Role: user (samodzielna rejestracja) + admin | **TAK** — wiele kolekcji auth [S16]; konto zakłada hook `onRecordRequestOTPRequest` [S12] (albo `createRule`) — **wymaga 1 hooka**; admin = pole `role` + reguły [S15] | **TAK** — `shouldCreateUser` (auto-rejestracja) [S27]; role w `app_metadata`/tabeli profili + RLS [S29] |
| 5 | Panel w stylu Airtable/NocoDB do edycji rekordów i listy uczestników | **CZĘŚCIOWO** — Dashboard PocketBase daje edycję rekordów, filtry, relacje, logi, backupy [S16, S21], ale **superuser widzi wszystko i ignoruje reguły** [S15] → dla organizatora budujemy `apps/admin` (tak jak w ADR-0002) | **CZĘŚCIOWO** — Studio (Table editor, SQL editor) jest w stacku [S26], ale w self-hosted chronione **jednym loginem HTTP basic auth** (`DASHBOARD_PASSWORD`) [S24] — brak kont per organizator |
| 6 | Bogate relacje: pielgrzymki→grupy→uczestnicy, plan/wydarzenia, pieśni, modlitwy, punkty mapy, ulubione | **TAK** — pola `relation` (multi, kaskady), `?expand=` w jednym żądaniu [S17]; kolekcje: `pielgrzymki`, `grupy`, `uczestnicy`, `wydarzenia`, `piesni`, `modlitwy`, `punkty_mapy`, `ulubione`, `memberships`. Źródło seeda: `legacy/pielgrzym-vue/src/data/{plan,songs,prayers,places}.json` [S37] | **TAK** — relacje FK w Postgresie + PostgREST z osadzaniem (`select=*,grupy(*)`) [S26] |
| 7 | REST/JS SDK dla Vue SPA, realtime lub tanie odpytywanie, upload plików, migracje/seed w git | **TAK** — REST + SDK JS [S14]; realtime **SSE** bez dodatkowej infrastruktury [S18]; upload + miniatury [S19]; migracje JS w `pb_migrations`, automigrate, `migrate up` [S20] | **TAK** — REST/RESTful z PostgREST + SDK JS [S26]; realtime = osobna usługa (Elixir) [S26]; Storage + imgproxy [S26]; migracje SQL w repo (CLI), seed własny |
| 8 | Przyjazny dla reverse proxy (Caddy/Nginx) w compose + HTTPS | **TAK** — zwykły HTTP na porcie wewnętrznym; Caddy automatyczny HTTPS [S36]; brak wymagań specjalnych | **TAK** — oficjalny przewodnik: Caddy lub Nginx, proxy na api-gw :8000, WebSocket dla Realtime, X-Forwarded, URL-e w `.env` [S31] |
| 9 | Backup/restore wolumenu danych | **TAK** — backup to ZIP `pb_data` z Dashboardu/API (+ S3), alternatywnie kopia katalogu lub `sqlite3 .backup`+rsync [S21]; **uwaga:** brak podkomendy CLI `backup` w 0.40.5 (patrz §6 pkt 6) | **CZĘŚCIOWO** — brak udokumentowanej procedury self-hosted [S24]; backupy to Twoja odpowiedzialność [S25] → `pg_dump`/snapshot wolumenu + `volumes/storage` [S26], wszystko ręcznie |

### 2.1 Kontrakt OTP PocketBase vs ADR-0003 (punkt po punkcie)

Weryfikacja na kodzie v0.40.5 [S4–S9]; ADR-0003 wylicza 10 wymagań wiążących.

| ADR-0003 | Stan | Dowód / korekta |
| --- | --- | --- |
| §1 wbudowane OTP (bez własnej implementacji) | **TAK** | trasy i logika w rdzeniu [S3, S4, S5] |
| §2 kod ważny 15 min, `TZ=UTC` | **TAK, po konfiguracji** | `otp.duration` w sekundach (10..86400) [S6] → 900; domyślnie 180 |
| §3 kod w bazie, nie w pamięci procesu | **TAK** | `_otps` + SQLite; cron sprząta wygasłe [S4, S7] |
| §3 ponowne żądanie nie unieważnia poprzedniego kodu | **TAK (z wyjątkiem)** | nowy kod to nowy wiersz, stare nie są kasowane; ale przy **>9** świeżych kodach PocketBase ponownie używa najstarszego i **nie wysyła już nowej wiadomości** [S4, l.60–95] — [wnioskowane z kodu] |
| §3 wysyłka nie blokuje odpowiedzi HTTP | **TAK** | `routine.FireAndForget(` po zapisie rekordu [S4] |
| §4 jednorazowość | **TAK** | kod kasowany po udanej walidacji [S5] |
| §5 limity: 1/60 s i 5/h na e-mail, 5 prób na kod, 20/h na IP | **CZĘŚCIOWO** | 5 prób/180 s na rekord jest w kodzie [S5]; limiter wbudowany jest **domyślnie wyłączony**, kluczuje po `RealIP()` (nie po e-mailu) [S8, S9] → limity „per e-mail” wymagają własnych reguł + hooka (licznik w kolekcji) |
| §6 brak enumeracji kont | **CZĘŚCIOWO / do przetestowania** | dla nieistniejącego adresu zwracane jest 200 z **losowym** `otpId` [S4, l.51–58] (zgodne z opisem w docs [S2]); ale w tej samej gałęzi handler zwraca błąd po zapisaniu odpowiedzi → **obowiązkowy test integracyjny** na status i ciało odpowiedzi |
| §7 brak haseł w systemie | **TAK, po konfiguracji** | `PasswordAuth.Enabled=false` w migracji kolekcji [S6]; przy OTP z MFA wyłączonym PocketBase i tak ustawia losowe hasło [S5] — użytkownik go nie zna |
| §8 kod w treści e-maila, nie link | **TAK** | szablon OTP z placeholderami `{OTP}`/`{OTP_ID}` [S2]; hook `onMailerRecordOTPSend` do modyfikacji treści [S12] |
| §10 token sesji 30 dni | **TAK, po konfiguracji** | `authToken.duration` (domyślnie 432000 s = 5 dni) [S6] → 2592000 |

### 2.2 Czego PocketBase **nie** daje z pudełka (do zrobienia w repo)

1. **Samodzielna rejestracja przy OTP** — hook `onRecordRequestOTPRequest`, który tworzy rekord auth, jeśli nie istnieje [S12, S4].
2. **Limity „per e-mail”** (1/60 s, 5/h) — wbudowany limiter jest per IP i domyślnie wyłączony [S8, S9].
3. **Wysyłka przez API transakcyjne (Resend/Postmark)** — rdzeń wysyła SMTP [S21]; wariant API wymaga hooka [S12] (nie zweryfikowano, patrz §1 luka 6).
4. **Backup jako podkomenda CLI** — w 0.40.5 katalog `cmd/` zawiera tylko `serve` i `superuser`; backupy są przez API/Dashboard/S3 [S21] (patrz §6.6).

---

## 3. Analiza

### 3.1 PocketBase — co ułatwia, co utrudnia

**Ułatwia:** jeden plik binarny + wolumen = brak serwera bazy do utrzymania; OTP, reguły dostępu, upload plików, realtime (SSE) i panel admina „w cenie” jednego kontenera [S2, S3, S15, S18, S19, S21]; migracje to pliki JS w `pb_migrations` z automigrate — schemat jest code-review-owalny i odtwarzalny z gita [S20]; backup to spójny ZIP katalogu danych [S21]; licencja MIT bez ograniczeń komercyjnych [S13].

**Utrudnia:** model dostępu to filtry-tekstowe, a nie SQL — złożone reguły (np. „organizator widzi tylko uczestników swojej pielgrzymki”) trzeba wyrazić przez back-relations i `?=`, i **przetestować negatywnie** [S15]; Dashboard ignoruje reguły dla superusera [S15], więc panel dla organizatora musi być osobną aplikacją (`apps/admin`); limity i zachowania OTP są częściowo hardcoded (5 prób/180 s [S5], limit 10 świeżych kodów [S4]) — konfiguracja nie pokrywa całego ADR-0003; rozszerzanie poza JS hooki wymaga własnego binarium Go [S22].

**Koszt operacyjny:** bardzo niski — 1 kontener, ~0 konfiguracji poza SMTP i wolumenem; wg FAQ wystarcza 2 vCPU/4 GB, cytowany przykład to VPS za 4 USD [S22]. Aktualizacja = podmiana tagu obrazu (migracje wchodzą przy starcie) [S20].

**Ryzyko migracyjne / lock-in:** baza to SQLite — nie ma „wyjścia przez Postgresa”; eksport danych trzeba zrobić skryptem (JS SDK/SQL) [S22]. Lock-in prawny: brak (MIT) [S13]. Lock-in techniczny: umiarkowany (reguły i hooki są specyficzne dla PocketBase).

### 3.2 Supabase (self-hosted) — co ułatwia, co utrudnia

**Ułatwia:** pełny Postgres (SQL, widoki, rozszerzenia, analityka) i standardowe narzędzia (psql, migracje SQL) [S24, S26]; RLS jako „prawdziwy” mechanizm bezpieczeństwa na poziomie bazy [S29]; Storage z S3 API + imgproxy do zdjęć [S26]; Realtime (Postgres→WebSocket) [S26]; SDK JS i dokumentacja dotycząca proxy/HTTPS jest oficjalna i konkretna [S31]; licencja Apache-2.0 [S30].

**Utrudnia:** to **13 usług** do uruchomienia, wersjonowania i monitorowania [S26]; trzeba zarządzać sekretami (POSTGRES_PASSWORD, JWT/JWKS, VAULT_ENC_KEY, SECRET_KEY_BASE, DASHBOARD_PASSWORD, klucze S3) [S24, S32]; Studio ma jeden login basic-auth — nie da się nim obsłużyć wielu organizatorów [S24]; OTP wymaga edycji szablonu Magic Link, żeby w ogóle zawierał `{{ .Token }}` [S27]; produkcyjnie **wymagany własny SMTP** (domyślny wysyła tylko do członków zespołu i 2 wiadomości/h) [S28]; brak udokumentowanej procedury backupu self-hosted [S24, S25].

**Koszt operacyjny:** wysoki dla jednej osoby — minimum 4 GB RAM / 2 vCPU / 40 GB dysku [S24]; aktualizacja to `update.sh` z three-way merge i ryzykiem konfliktów; mieszanie wersji usług „compatibility is not guaranteed” [S24]; dokumentacja wprost wylicza odpowiedzialności: utrzymanie Postgresa, hardening, HA, backup, monitoring [S25]. To profil „mały zespół DevOps”, nie „jedna osoba po godzinach”.

**Ryzyko migracyjne / lock-in:** migracja OD Supabase jest łatwiejsza (Postgres + SQL), ale migracja DO Supabase z PocketBase wymaga przepisania reguł na policies. Lock-in prawny: brak (Apache-2.0), ale uwaga: warstwa hostowana to inny produkt; self-hosted nie ma SLA ani wsparcia [S25].

### 3.3 Alternatywy — czy biją finalistów na którymś kryterium?

- **Directus** (panel Airtable-like + REST/GraphQL): bije PocketBase **na polu panelu** — ale przegrywa na kryterium „OTP natywnie” (auth to hasła/OAuth/SSO) i na licencji: repo przeszło na **Monospace Sustainable Core License 1.0** (nie-OSI, klauzula „Permitted Purpose”) [S34] — niedopuszczalne przy założeniu „brak lock-inu prawniczego”. **Odrzucony.**
- **NocoDB** (dokładnie interfejs Airtable): bije finalistów **na polu UI arkusza**, ale nie jest backendem aplikacji (słaby model relacji i brak SDK do logiki domenowej), a OTP nie jest jego mechanizmem logowania. Licencji nie zweryfikowano (brak dostępu do pliku LICENSE). **Odrzucony jako fundament** (może zostać narzędziem pomocniczym dla organizatora).
- **Appwrite**: ma natywne **Email OTP** [S35] i licencję BSD-3 [S35] — bije PocketBase na polu „gotowe OTP + storage + functions”, ale przegrywa na kryterium 1 (self-host wymaga zainstalowania i utrzymania wielu kontenerów) i 5 (konsola nie jest panelem per-pielgrzymka). **Odrzucony.**
- **Własny backend Node/NestJS + Postgres**: bije oba finalisty **tylko** na polu dowolności modelu — i przegrywa na koszcie: trzeba napisać auth, OTP, limity, CRUD, reguły, upload, panel i backupy. Przy jednoosobowym zespole to tygodnie zamiast dni. **Odrzucony.**

---

## 4. Rekomendacja

**Wygrywa PocketBase (v0.40.x, przypięta wersja) uruchamiany w compose za Caddy.**

Uzasadnienie w jednym akapicie: wszystkie 9 wymagań spełnia **jednym kontenerem** i jednym wolumenem; OTP na e-mail jest w rdzeniu i — co najważniejsze dla wymagania „kod ma nie wygasnąć” — kod jest **rekordem w bazie**, nie stanem w pamięci procesu [S4, S7], więc restart kontenera i wolna wysyłka SMTP nie kasują kodu; limity, czas życia i długość kodu są konfigurowalne w migracji [S6]; reguły per rekord (z `?=` i back-relations) pokrywają multi-pielgrzymkowość bez pisania SQL-a [S15]; migracje i seed żyją w gicie [S20]; backup to skopiowanie katalogu [S21]; licencja MIT [S13]; a całość działa na VPS, na którym Supabase self-hosted dopiero zaczyna być bezpieczne (4 GB min vs. 8 GB zalecane) [S22, S24]. Supabase wygrywa tylko tam, gdzie potrzebny jest **Postgres jako produkt analityczny** albo horyzontalne skalowanie — a to nie jest skala tego projektu (dziesiątki pielgrzymek, jednoosobowe utrzymanie) [S22, S25].

**Kiedy wybrać Supabase (co musiałoby się zmienić):**
1. Pojawia się potrzeba **analityki SQL** i raportowania poza aplikacją (BI, widoki materializowane, eksporty dla kurii). Wtedy Postgres [S26] jest argumentem, którego PocketBase nie przebije [S22].
2. Rośnie **współbieżność zapisu** (np. setki jednoczesnych zapisów uczestników) albo wymóg **HA/redundancji** — SQLite ma jednego zapisującego [S22].
3. Zespół ma kompetencje Postgresa i **min. 8 GB RAM / 4 vCPU** oraz czas na utrzymanie 13 usług i `update.sh` [S24, S25].
4. Pojawia się wymóg **współdzielonego panelu z wieloma kontami organizatorów** — ale wtedy i tak trzeba pamiętać, że self-hosted Studio ma tylko basic-auth [S24], więc przewaga jest mniejsza niż się wydaje.

**Zalecana korekta ADR-0002 (nie blokuje decyzji):** przypiąć wersję **0.40.5** (wydanie 2026-10-08 [S1]) zamiast `0.30.0` z `.env.example`, bo kontrakt OTP i nazwy opcji kolekcji weryfikowałem na 0.40.5; ADR-0002 sam wymaga „sprawdzić dokładny kontrakt endpointów w wersji, którą przypniemy” [S37].

---

## 5. Architektura wdrożenia (compose dla PocketBase)

Plik: `infra/docker/docker-compose.yml` (dev: `docker-compose.override.yml`), zgodnie z ADR-0009 §6 [S37]. Usługi:

| Usługa | Obraz (pin!) | Porty | Wolumeny | Zmienne | Healthcheck |
| --- | --- | --- | --- | --- | --- |
| `caddy` | `caddy:<pin>` (np. 2.x-alpine; tag do sprawdzenia w zadaniu) | `80:80`, `443:443` (+443/udp) | `caddy_data`, `caddy_config`, `./infra/caddy/Caddyfile`, statyczne buildy `web`/`admin` (lub reverse proxy do nich) | `APP_DOMAIN`, `CADDY_EMAIL` [S37] | `caddy validate --config /etc/caddy/Caddyfile` lub `wget` na :80 |
| `api` | **własny build** `apps/api/Dockerfile` wg wzoru z dokumentacji (`ARG PB_VERSION=0.40.5`, alpine, `ADD` binarki + weryfikacja SHA256) [S21] **albo** `ghcr.io/muchobien/pocketbase:<pin>` [S23] | wewnętrznie `8090` (nie publikować na prod; dev override: `8090:8090`) | `pb_data:/pb/pb_data` (docs) — jeśli obraz społecznościowy, to `/pb_data` [S21, S23] | `TZ=UTC`, `PB_VERSION`, `PB_ENCRYPTION_KEY` (szyfrowanie ustawień, w tym SMTP) [S21], `GOMEMLIMIT` przy limicie pamięci [S21], `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` tylko na pierwszy start [S23] | `wget -qO- http://127.0.0.1:8090/api/health` [S10] |
| `web` | build `apps/web` → `nginx:alpine` (pin) | wewnętrznie `80` | statyczne pliki w obrazie | `VITE_PB_URL` (build-time) [S37] | `wget -qO- http://127.0.0.1/` |
| `admin` | build `apps/admin` → `nginx:alpine` (pin) | wewnętrznie `80` | — | jak wyżej | jak wyżej |
| `backup` (opcjonalnie) | `alpine:<pin>` + `sqlite`/curl | brak | `pb_data:ro`, `backups` | `PB_URL`, konto superusera do Backups API | brak (job cron) |

Uwaga o ścieżce DANYCH: ADR-0002 mówi `/pb/pb_data`, a `.env.example` ustawia `PB_PORT=8090` (konwencja obrazu społecznościowego, gdzie wolumen to `/pb_data`, a port 8090) [S23, S37]. Rekomendacja: **własny Dockerfile** wg wzoru z dokumentacji (port wewnętrzny ustawiamy flagą `--http=0.0.0.0:8090`, wolumen `/pb/pb_data`) — wtedy oba ustalenia z repo są spełnione, a łańcuch dostaw jest pod naszą kontrolą.

**Wysyłka e-mail (OTP):**
1. **Wariant A (rekomendowany): SMTP dostawcy transakcyjnego.** PocketBase wysyła przez SMTP; dokumentacja wymienia MailerSend, Brevo, SendGrid, Mailgun, AWS SES [S21] — wszyscy udostępniają endpoint SMTP. Konfiguracja: `SMTP_HOST/PORT/USERNAME/PASSWORD` + `MAIL_FROM` [S37], wpisywane w Settings → Mail (mogą być zaszyfrowane `PB_ENCRYPTION_KEY` [S21]). Zaleta: działają też inne maile systemowe PocketBase (alerty logowania, zmiana e-maila).
2. **Wariant B (opcjonalny): API transakcyjne (Resend/Postmark).** Wymaga hooka `onMailerRecordOTPSend`, który wysyła wiadomość przez HTTP i nie przepuszcza jej do SMTP [S12] — **nie zweryfikowano** (patrz §1.6); jeśli wdrożymy, musi mieć test integracyjny i fallback na SMTP.
3. Wymagane przed produkcją: SPF/DKIM/DMARC domeny nadawcy, treść bez linków (kod w treści) — zgodnie z ADR-0003 §8 [S37].

**Serwowanie SPA w tym samym compose:** Caddy trzyma `web` pod `/` i `admin` pod `/admin`, a `/api/*` oraz `/_/` (panel PocketBase, dostęp ograniczony do administratora technicznego) proxuje do `api:8090`. Alternatywa bez osobnych kontenerów: PocketBase potrafi serwować statyki z `pb_public` z fallbackiem na `index.html` (`apis.Static(fsys, indexFallback)`) [S11] — wtedy SPA i API są na jednym origin (mniej CORS), ale tracimy separację warstw; rekomendacja: Caddy + osobne obrazy `nginx` dla `web`/`admin`.

**Migracje i seed:** `apps/api/migrations/*.js` (schema, reguły, `otp`/`authToken`/`passwordAuth`) uruchamiane `pocketbase migrate up` w entrypoincie kontenera [S20, S37]; seed `apps/api/seed/seed.mjs` idempotentny, dane z `legacy/pielgrzym-vue/src/data/*.json` [S37].

**Backup:** (a) Backups API/Dashboard → ZIP `pb_data` (+ opcjonalnie S3) [S21]; (b) `infra/scripts/backup.sh`: `sqlite3 .backup` na wolumen read-only + `rsync`/kopia poza host [S21]; (c) opcjonalnie Litestream do replikacji ciągłej [S22]. Restore = podmiana `pb_data` przy zatrzymanym kontenerze [S21] — procedura musi być **przetestowana** (zadanie D-07 w ADR-0002 [S37]).

---

## 6. Ryzyka i obejścia

1. **Rozjazd wersji (0.30.0 w `.env.example` vs 0.40.5 bieżące)** — kontrakt OTP i nazwy opcji kolekcji zmieniają się między minorami PocketBase [S1, S6, S37]. → Przypiąć **jedną** wersję (rekomendacja: 0.40.5) w `PB_VERSION`, w ADR i w obrazie; test integracyjny `request-otp`→`auth-with-otp` jako bramka CI (ADR-0006, zadanie A-02).
2. **Brak oficjalnego obrazu Docker** [S21] → łańcuch dostaw przez obraz społecznościowy [S23] albo własny Dockerfile. → Budować własny obraz z binarki, z **weryfikacją SHA256** (przykład w docs jej nie ma [S21]) i pinem `PB_VERSION`; nie używać `latest` (zgodnie z ADR-0002 pkt 1).
3. **Limiter domyślnie wyłączony i per IP** [S8, S9] → wymagania ADR-0003 §5 (per e-mail, 1/60 s, 5/h) nie są spełnione „z pudełka”. → Włączyć `RateLimits.Enabled`, dodać reguły dla `*:requestOTP`/`*:authWithOTP` i `POST /api/collections/users/request-otp`, a limit per e-mail zrealizować hookiem liczącym żądania w kolekcji; test negatywny (6. żądanie = 429).
4. **Więcej niż 9 świeżych kodów → brak nowej wysyłki** (ponowne użycie najstarszego rekordu) [S4] — użytkownik może nie dostać maila, choć dostanie `otpId`. → Twardy cooldown 60 s w UI (ADR-0003 §5), informacja „użyj kodu z poprzedniej wiadomości”, monitoring logu ostrzeżenia; przy 15-minutowym TTL ryzyko dotyczy tylko patologicznego klikania.
5. **Enumeracja kont / niejednoznaczna odpowiedź** — dummy 200 z losowym `otpId`, ale handler zwraca też błąd [S4] → status i ciało mogą się różnić między istniejącym a nieistniejącym adresem. → Test integracyjny porównujący status, ciało i czas odpowiedzi dla obu przypadków (ADR-0003 §6); jeśli różnica wystąpi — hook nadpisujący odpowiedź.
6. **`pocketbase backup` jako komenda CLI nie istnieje w 0.40.5** (katalog `cmd/` = `serve`, `superuser`) → ADR-0009 §3 i ADR-0002 pkt 7 odwołują się do `pocketbase backup` [S37]. → Zmienić procedurę na Backups API/Dashboard [S21] + backup wolumenu; poprawić ADR (nowy ADR, bo zatwierdzonego się nie edytuje — AGENTS.md §10.1).
7. **Dashboard PocketBase ignoruje reguły dla superusera** [S15] → łatwo o edycję danych niewłaściwej pielgrzymki. → Organizatorzy **nie dostają** kont superusera; panel dla nich to `apps/admin` na regułach; konto superusera tylko dla administratora technicznego (ADR-0002 pkt 6).
8. **SQLite = jeden zapisujący**; import uczestników potrafi zablokować zapisy [S22]. → Operacje masowe partiami poza godzinami szczytu, brak ciężkich raportów w aplikacji, WAL (domyślnie) [S22]; przy wzroście — patrz §4 (kiedy Supabase).
9. **Wolumen danych na bind-mountcie Windows/SMB** → ryzyko blokad plików SQLite. → Nazwany wolumen Dockera w produkcji (`pb_data`), bind-mount tylko w dev override; nigdy `pb_data` w katalogu synchronizowanym z chmurą (ADR-0002 pkt 2).
10. **Dostarczalność maili** — kod w spamie = brak logowania [S28, S37]. → SPF/DKIM/DMARC, dostawca transakcyjny, test dostarczalności na Gmail/Outlook/WP przed startem; komunikat „sprawdź spam” w UI.
11. **Token sesji 30 dni w `localStorage`** (ADR-0003 §10) → XSS = przejęcie sesji. → CSP bez `unsafe-inline`, brak `v-html` na treściach użytkownika, krótszy TTL dla admina, wylogowanie unieważniające token (AGENTS.md §5, §8.1) [S37].
12. **Hooki JS mają ograniczenia środowiska** (sandbox JS, brak pełnego Node/npm; `require` tylko lokalnych plików) [S22] — złożona logika (np. import XLSX) może wymagać własnego binarium Go. → Trzymać logikę w `apps/api/hooks` możliwie cienko, cięższe operacje robić skryptem seed/import po stronie Node z SDK [S14]; decyzję o Go podjąć dopiero po konkretnej porażce (ADR-0002 „Negatywne”).
13. **Brak natywnego OTP dla admina w przeglądarce** — panel PocketBase loguje superusera hasłem [S2, S6], co jest wyjątkiem od „zero haseł”. → Świadomie zaakceptować (konto techniczne, długie hasło z menedżera, MFA włączone [S2]) i opisać w ADR/operacje; organizatorzy logują się OTP w `apps/admin`.
14. **Reguły dostępu jako tekst = ryzyko cichego wycieku między pielgrzymkami.** → Obowiązkowy test negatywny dla każdej kolekcji (AGENTS.md §9.2), przegląd reguł w migracjach, brak zmian reguł w Dashboardzie (ADR-0002 pkt 3).

---

## 7. Źródła

1. PocketBase — kanał wydań (wersje i daty): https://github.com/pocketbase/pocketbase/releases.atom
2. PocketBase — uwierzytelnianie (OTP, MFA, superuserzy): https://pocketbase.io/docs/authentication/
3. PocketBase v0.40.5 — trasy auth (`record_auth.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/record_auth.go
4. PocketBase v0.40.5 — żądanie OTP (`record_auth_otp_request.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/record_auth_otp_request.go
5. PocketBase v0.40.5 — weryfikacja OTP (`record_auth_with_otp.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/record_auth_with_otp.go
6. PocketBase v0.40.5 — opcje auth kolekcji (OTP, token, passwordAuth): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/core/collection_model_auth_options.go
7. PocketBase v0.40.5 — model OTP i cron czyszczenia: https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/core/otp_model.go
8. PocketBase v0.40.5 — ustawienia i domyślne limity (`settings_model.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/core/settings_model.go
9. PocketBase v0.40.5 — middleware limitu (`middlewares_rate_limit.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/middlewares_rate_limit.go
10. PocketBase v0.40.5 — healthcheck (`apis/health.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/health.go
11. PocketBase v0.40.5 — router i API (`apis/base.go`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/apis/base.go
12. PocketBase v0.40.5 — typy hooków JS (m.in. `onRecordRequestOTPRequest`): https://raw.githubusercontent.com/pocketbase/pocketbase/v0.40.5/plugins/jsvm/internal/types/generated/types.d.ts
13. PocketBase — licencja MIT: https://raw.githubusercontent.com/pocketbase/pocketbase/master/LICENSE.md
14. PocketBase JS SDK: https://github.com/pocketbase/js-sdk
15. PocketBase — reguły i filtry API: https://pocketbase.io/docs/api-rules-and-filters/
16. PocketBase — kolekcje: https://pocketbase.io/docs/collections/
17. PocketBase — relacje i `expand`: https://pocketbase.io/docs/working-with-relations/
18. PocketBase — API realtime (SSE): https://pocketbase.io/docs/api-realtime/
19. PocketBase — pliki i miniatury: https://pocketbase.io/docs/files-handling/
20. PocketBase — migracje JS i automigrate: https://pocketbase.io/docs/js-migrations/
21. PocketBase — wdrożenie produkcyjne (Docker, backup, SMTP, limiter): https://pocketbase.io/docs/going-to-production/
22. PocketBase — FAQ (skala, SQLite, Litestream): https://pocketbase.io/faq
23. Obraz społecznościowy `muchobien/pocketbase-docker`: https://github.com/muchobien/pocketbase-docker
24. Supabase — self-hosting z Dockerem (usługi, wymagania, aktualizacje, Studio): https://supabase.com/docs/guides/self-hosting/docker
25. Supabase — przegląd self-hostingu i odpowiedzialności: https://supabase.com/docs/guides/self-hosting/
26. Supabase — manifest compose (13 usług, tagi obrazów): https://raw.githubusercontent.com/supabase/supabase/master/docker/docker-compose.yml
27. Supabase — logowanie bezhasłowe (magic link / OTP 6-cyfrowy): https://supabase.com/docs/guides/auth/auth-email-passwordless
28. Supabase — własny SMTP: https://supabase.com/docs/guides/auth/auth-smtp
29. Supabase — Row Level Security i grants: https://supabase.com/docs/guides/database/postgres/row-level-security
30. Supabase — licencja Apache-2.0: https://raw.githubusercontent.com/supabase/supabase/master/LICENSE
31. Supabase — reverse proxy i HTTPS (Caddy/Nginx): https://supabase.com/docs/guides/self-hosting/self-hosted-proxy-https
32. GoTrue — konfiguracja (OTP/SMTP): https://raw.githubusercontent.com/supabase/auth/master/internal/conf/configuration.go oraz https://raw.githubusercontent.com/supabase/auth/master/example.env
33. GoTrue — model użytkownika (tokeny w bazie): https://raw.githubusercontent.com/supabase/auth/master/internal/models/user.go
34. Directus — licencja MSCL 1.0: https://raw.githubusercontent.com/directus/directus/main/license
35. Appwrite — licencja BSD-3 i Email OTP: https://raw.githubusercontent.com/appwrite/appwrite/master/LICENSE , https://appwrite.io/docs/products/auth/email-otp
36. Caddy — automatyczny HTTPS: https://caddyserver.com/docs/automatic-https
37. Repo: [ADR-0002](../adr/0002-backend-pocketbase.md), [ADR-0003](../adr/0003-auth-email-otp.md), [ADR-0009](../adr/0009-cicd-github-actions.md), `.env.example`, `package.json`, `AGENTS.md`, `legacy/pielgrzym-vue/src/data/*.json`
