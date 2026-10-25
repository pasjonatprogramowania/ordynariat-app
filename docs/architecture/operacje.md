# Operacje — wdrożenie, backup, odzyskiwanie

> Runbook dla osoby utrzymującej system. Każda procedura jest **wykonywalna** —
> jeśli czegoś tu nie ma, to znaczy, że procedura nie istnieje i trzeba ją dopisać.
> Realizuje [ADR-0009](../adr/0009-cicd-github-actions.md) i [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).

## 1. Porty i adresy

> Zweryfikowano: 2026-10-25 · 38552d8 · deweloper

| Usługa | Port lokalny | Ścieżka produkcyjna |
| --- | --- | --- |
| Caddy (wejście) | 8080 | `https://<domena>/` |
| Aplikacja pielgrzyma | — | `/` |
| Panel organizatora | — | `/admin/` |
| API PocketBase | 8090 | `/api/` |
| Panel diagnostyczny PocketBase | 8090 | **niedostępny publicznie** (tylko przez SSH tunnel) |

> Panel `/_/` **nie może** być wystawiony na świat. Daje pełny dostęp do bazy.
> W `Caddyfile` ma jawne `respond 404` (zadanie `D-04`).

## 2. Wdrożenie

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

### 2.1 Przed tagiem: wpis w CHANGELOG i release notes

Zanim utworzysz tag wydania, dopisz wpis w `CHANGELOG.md` i przygotuj release notes
według konwencji z zadania N-10. Pliki `CHANGELOG.md` i `scripts/changelog.mjs`
powstają równolegle w N-10 — do tego czasu wpis zrób ręcznie: data, lista zmian
pogrupowana (dodane / poprawione / bezpieczeństwo), numer tagu. Wydanie bez wpisu
w changelogu jest niekompletne — organizator nie dowie się, co się zmieniło.

### 2.2 Wdrożenie standardowe (z CI)

```bash
# 1. Utwórz tag — to uruchamia workflow deploy
git tag -a v0.2.0 -m "Wydanie 0.2.0"
git push origin v0.2.0     # WYMAGA ZGODY CZŁOWIEKA
```

Workflow (`.github/workflows/deploy.yml`) wykonuje po kolei:

1. `release.yml` buduje obrazy i publikuje do `ghcr.io` z tagami `sha-<krótki>` i `v0.2.0`,
2. SSH na serwer wywołuje `infra/scripts/deploy.sh v0.2.0` (D-10),
3. `deploy.sh` czeka na obrazy w ghcr.io, wykonuje **backup bazy**
   (`infra/scripts/backup.sh` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)), `pull`, `up -d`, healthcheck,
4. **smoke test** (`infra/scripts/smoke.sh`, D-10),
5. przy niepowodzeniu smoke testu — **automatyczny rollback** do poprzedniego tagu.

### 2.3 Wdrożenie ręczne (awaryjne)

```bash
ssh deploy@<serwer>
cd /srv/ordynariat
docker login ghcr.io                      # obraz prywatny; token z packages:read
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/deploy.sh v0.2.0
```

`deploy.sh` sam wykonuje backup (przez `infra/scripts/backup.sh` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)), czeka
na obrazy w ghcr.io (maks. 10 min), zmienia `IMAGE_TAG`, robi `pull`/`up -d`,
czeka na healthcheck i uruchamia smoke test. Brak backupu = kod 2 i brak zmian.

### 2.4 Rollback

```bash
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/rollback.sh v0.1.0 --reason "regresja po v0.2.0"
# skrypt: sprawdza obraz i kompatybilność migracji, zmienia IMAGE_TAG,
# podnosi stack, robi smoke test; przy błędzie przywraca wersję sprzed rollbacku.
```

**Rollback kodu nie cofa migracji bazy.** Migracje muszą być zgodne wstecz
(dodaj pole → wypełnij → dopiero w kolejnym wydaniu usuwaj stare). Jeśli wydanie
zawiera migrację nieodwracalną, rollback wymaga odtworzenia backupu — patrz § 4.

### 2.5 Smoke test — co dokładnie sprawdza

| # | Sprawdzenie | Oczekiwany wynik |
| --- | --- | --- |
| 1 | `GET /healthz` | `200`, treść `ok` |
| 2 | `GET /` | `200`, zawiera `<div id="app">` |
| 3 | `GET /admin/` | `200` |
| 4 | `GET /api/health` | `200` |
| 5 | `POST /api/collections/users/request-otp` z nieistniejącym adresem | `200 {"otpId":...}` (PocketBase 0.40.5; bez kodu OTP — patrz `auth-kontrakt.md` § 3) |
| 6 | `GET /api/collections/songs/records` | `200`, `Content-Type: application/json` |
| 7 | głęboki link `/spiewnik/barka` | `200` (fallback SPA działa) |
| 8 | `GET /_/` | `404` (panel diagnostyczny zablokowany) |

Jeśli którykolwiek punkt zawiedzie — wdrożenie jest nieudane. Skrypt:
`bash infra/scripts/smoke.sh http://localhost:8080` (adres z `BASE_URL`).

### 2.6 Środowiska

| Środowisko | Plik compose | Domena | Sekrety | Dane |
| --- | --- | --- | --- | --- |
| local | `docker-compose.yml` + `docker-compose.override.yml` | `http://localhost:8080` | `.env` (lokalny) | fikstury demo |
| staging | `docker-compose.yml` + `docker-compose.staging.yml` | `staging.<domena>`, Basic Auth | `STAGING_*` | wyłącznie fikstury `example.com` |
| production | `docker-compose.yml` | `<domena>`, HTTPS | `DEPLOY_*` | dane rzeczywiste uczestników |

Staging: osobny projekt compose (`ordynariat-staging`), osobne wolumeny,
`SEED_ON_START=true` i Basic Auth + `X-Robots-Tag: noindex`. **Zakaz kopiowania
bazy produkcyjnej na staging** — nawet zanonimizowanej (ADR-0018).

### 2.7 Rejestr wdrożeń i rollbacków

| Data | Wersja | Kto | Smoke | Rollback | Powód |
| --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | pierwszy wpis po wdrożeniu |

`deploy.sh` i `rollback.sh` wypisują linię `ROLLBACK|data|z_tag|na_tag|powód|wynik`,
którą człowiek wkleja do tabeli. Rollback obrazu nie cofa migracji bazy — patrz § 6.

## 3. Backup

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

### 3.1 Co jest w wolumenie `pb_data`

| Zawartość | Dlaczego krytyczne |
| --- | --- |
| `data.db` | cała baza: użytkownicy, pielgrzymki, uczestnicy, treści |
| `data.db-wal`, `data.db-shm` | dziennik WAL — **bez nich backup może być niespójny** |
| `types.d.ts` | wygenerowane typy (odtwarzalne) |
| `storage/` | przesłane pliki (zdjęcia, załączniki) |
| klucz podpisu tokenów | **jego utrata wylogowuje wszystkich** |

### 3.2 Harmonogram

| Typ | Częstotliwość | Retencja | Miejsce |
| --- | --- | --- | --- |
| Codzienny | 03:00 UTC | 7 dni | serwer (dysk) |
| Tygodniowy | niedziela 03:30 | 4 tygodnie | serwer + magazyn zewnętrzny (UE) |
| Miesięczny | 1. dzień miesiąca | 12 miesięcy | magazyn zewnętrzny (UE) |
| Przed wdrożeniem | przy każdym deploy | 5 ostatnich | serwer |

Wszystkie backupy wysyłane poza serwer są **szyfrowane** przed wysłaniem.

> **Uwaga zweryfikowana na kodzie PocketBase 0.40.5: podkomenda `pocketbase backup`
> NIE ISTNIEJE.** Dostępne komendy to tylko `serve` i `superuser`
> (patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md)). Zatwierdzona metoda to
> **dwa niezależne warianty jednocześnie**:
>
> 1. **Backups API** — `POST /api/backups` z uwierzytelnieniem kontem superusera;
>    tworzy spójny ZIP katalogu danych.
> 2. **Kopia wolumenu** — `sqlite3 data.db ".backup ..."` (spójny snapshot bazy
>    mimo działającego serwera) + `rsync` katalogu `storage/`.
>
> Skrypt `infra/scripts/backup.sh` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md) wykonuje oba. Kopia z dnia jest uznana za udaną
> tylko wtedy, gdy **oba** warianty się powiodły.

### 3.3 Backup ręczny przed ryzykowną operacją

```bash
./infra/scripts/backup.sh --label "przed-migracja-2026-11"  # [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)
ls -lh /var/backups/ordynariat/ | tail -5
```

Sukces: na liście jest świeży plik `.tar.gz.age` z dzisiejszą datą i rozmiarem
zbliżonym do poprzednich (nie zero, nie kilka KB). Niepowodzenie: brak pliku
albo rozmiar o rząd wielkości mniejszy — patrz § 12(e).

## 4. Odtworzenie z backupu

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

> **Ta procedura jest testowana na środowisku stagingowym raz na kwartał.**
> Nietestowany backup nie jest backupem. Wynik testu zapisujemy w § 4.4.

### 4.1 Odtworzenie na staging

```bash
# 1. Zatrzymaj stack stagingowy
docker compose -f docker-compose.staging.yml down

# 2. Rozpakuj backup
age -d -i ~/.age/key.txt /var/backups/ordynariat/ordynariat-2026-11-01.tar.gz.age \
  | tar -xzf - -C /srv/ordynariat-staging/

# 3. Podnieś stack
docker compose -f docker-compose.staging.yml up -d

# 4. Zweryfikuj
./infra/scripts/smoke.sh --base-url https://staging.<domena>  # [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)
```

### 4.2 Weryfikacja po odtworzeniu (obowiązkowa)

| # | Co sprawdzić | Jak |
| --- | --- | --- |
| 1 | Liczba użytkowników | `SELECT COUNT(*) FROM users` w stosunku do stanu sprzed |
| 2 | Liczba pielgrzymek i uczestników | porównanie z rejestrem |
| 3 | Logowanie OTP działa | wyślij kod na testowy adres |
| 4 | Pliki z `storage/` są dostępne | otwórz losowe zdjęcie z galerii pielgrzymki |
| 5 | Reguły dostępu działają | test: użytkownik A nie widzi uczestnika B |

### 4.3 Odtworzenie na produkcji (sytuacja awaryjna)

```bash
docker compose down
mv pb_data pb_data_broken_$(date +%F)
# rozpakuj wybrany backup do pb_data
docker compose up -d
./infra/scripts/smoke.sh  # [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)
```

**Nie usuwaj `pb_data_broken`** przed potwierdzeniem, że odtworzenie się powiodło.

### 4.4 Rejestr testów odtworzenia

| Data | Osoba | Backup | Wynik | Uwagi |
| --- | --- | --- | --- | --- |
| — | — | — | — | pierwszy wpis po wdrożeniu środowiska stagingowego |

## 5. Monitoring

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

**Alert bez odbiorcy jest bezużyteczny** — każdy wiersz poniżej ma przypisaną rolę,
kanał i czas reakcji. Lista kontaktów (numery, adresy) jest poza repozytorium,
w miejscu wskazanym w § 10.

| Alert | Próg | Narzędzie | Odbiorca (rola i kanał) | Czas reakcji | Procedura |
| --- | --- | --- | --- | --- | --- |
| Dostępność `/healthz` | 2 nieudane próby z rzędu | zewnętrzny monitor uptime | utrzymujący system, telefon i e-mail z listy kontaktów (§ 10) | 15 min w dzień, 1 h w nocy | § 11, potem § 12(a) |
| Miejsce na dysku | poniżej 20% wolnego | cron i skrypt na serwerze | utrzymujący system, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 12(b) |
| Wiek ostatniego backupu | powyżej 26 h | cron i skrypt na serwerze | utrzymujący system, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 3 i § 12(e) |
| Błędy 5xx w API | powyżej 10 w 5 min | logi Caddy | utrzymujący system, telefon z listy kontaktów (§ 10) | 30 min | § 11 krok 4, potem § 12(a) |
| Nieudane wysyłki e-mail | powyżej 5 w 15 min | tabela `email_messages` i cron | utrzymujący system, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 7 (wiersz SMTP) i panel dostawcy poczty |
| Liczba żądań OTP na IP | powyżej 100/h | logi limitera i Caddy | utrzymujący system, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 7 (wiersz 429) i ADR-0011 |
| Nieudane weryfikacje OTP | powyżej 20/h | tabela `security_events` i logi | utrzymujący system, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 7 (OTP) i przegląd `security_events` |
| Nowa podatność krytyczna | CVSS ≥ 9,0 lub `critical` | `security.yml` i Dependabot | administrator systemu, e-mail z listy kontaktów (§ 10) | 7 dni | rejestr wyjątków R-12 i `security.md` |
| Zaległy raport retencyjny | raport `planned` po terminie powyżej 24 h | tabela `retention_reports` | administrator danych, e-mail z listy kontaktów (§ 10) | tego samego dnia | § 12(f) i procedura R-03 |
| Rozmiar `data.db` | wzrost o ponad 50% w tydzień bez wyjaśnienia | cron | utrzymujący system, e-mail z listy kontaktów (§ 10) | w tym samym tygodniu | § 7 i uzgodnienie z organizatorem |

## 6. Migracje bazy

> Zweryfikowano: 2026-10-25 · 38552d8 · deweloper

```bash
# Stan: entrypoint przy starcie wypisuje liczbę plików i wynik migrate up.
# Ponowny start na aktualnej bazie daje "No new migrations to apply."
docker compose logs api | Select-String -Pattern "entrypoint|migrations"

# Wykonaj ręcznie (normalnie robi to entrypoint przy starcie kontenera)
docker compose exec api /pb/pocketbase migrate up \
  --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations

# Porządki w _migrations po USUNIĘCIU pliku migracji (nie w normalnym wdrożeniu)
docker compose exec api /pb/pocketbase migrate history-sync \
  --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations

# Kontrola kompatybilności wstecz (przed rollbackiem i w PR)
node scripts/check-migration-compat.mjs
```

> PocketBase 0.40.5 **nie ma** podkomend `history` ani `up --dry-run`
> (potwierdzone na binarcie; patrz ADR-0011). Stan odczytujemy z logów
> entrypointu, a `history-sync` służy wyłącznie do czyszczenia wpisów
> po skasowanym pliku migracji.

Skrypt `check-migration-compat.mjs` analizuje sekcje `up` plików
`apps/api/migrations/*.js` i blokuje usunięcie pola/kolekcji oraz zmianę typu
pola. To heurystyka — przy wątpliwości decyduje człowiek (AGENTS.md § 13 pkt 2).
Zasady pisania migracji: `apps/api/migrations/README.md`.

**Zasady:**
1. Migracja uruchamia się automatycznie przy starcie kontenera — nie trzeba jej wywoływać ręcznie na produkcji.
2. Migracja musi być **idempotentna** i przechodzić na **czystej** bazie (test `T-06`).
3. Zmiany nieodwracalne (usunięcie pola/kolekcji) rozkładamy na dwa wydania.
4. Migracja, która nie przechodzi na czystej bazie, **blokuje merge** w CI.
5. **Nigdy** nie edytujemy migracji, która trafiła już na produkcję — piszemy nową.

## 7. Częste problemy

> Zweryfikowano: 2026-10-25 · 38552d8 · deweloper

| Objaw | Przyczyna | Rozwiązanie |
| --- | --- | --- |
| Aplikacja biała po `docker compose up` | brak `VITE_PB_URL` w buildzie frontendu | zmienne `VITE_*` wstrzykiwane w **czasie budowy**; przebuduj obraz |
| Stara wersja w przeglądarce | service worker serwuje stary cache | DevTools → Application → Service Workers → Unregister; wyczyść cache |
| Kod OTP odrzucany natychmiast | brak `TZ=UTC` w kontenerze API | ustaw `TZ=UTC` w `.env` i `docker compose up -d --force-recreate api` |
| Brak e-maili z kodem | SMTP nie skonfigurowane albo trafia do spamu | `docker compose logs api \| Select-String -Pattern "mail"`; sprawdź tabelę `email_messages`; skonfiguruj SPF/DKIM/DMARC |
| `404` po odświeżeniu `/spiewnik/barka` | brak fallbacku SPA w Caddy | sprawdź sekcję `handle` w `Caddyfile` (zadanie `D-04`) |
| `/admin/` puste, assety 404 | zły `base` w Vite dla admina | `base: '/admin/'` w `apps/admin/vite.config.ts` |
| Migracja nie przechodzi | konflikt schematu albo brak wolumenu | `docker compose logs api` (linia `[entrypoint] migracje...`); sprawdź, czy `pb_data` jest zapisywalne |
| Wolumen `pb_data` pusty po restarcie | brak nazwanego wolumenu w compose | popraw `volumes:` i **nie** używaj `down -v` |
| Brak miejsca na dysku | logi i backupy | rotacja logów Dockera; retencja backupów (§ 3.2); szczegóły w § 12(b) |
| Użytkownik nie dostaje maila, ale API zwraca sukces | 10 nieużytych, niewygasłych kodów dla tego adresu — PocketBase używa najstarszego rekordu i nie wysyła nowej wiadomości | sprawdź liczbę rekordów w `_otps` dla tego adresu; UI musi wymuszać cooldown 60 s; patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| 429 przy wysyłce kodu dla całej grupy naraz | wbudowany limiter kluczuje po adresie IP, a pielgrzymi dzielą jedno WiFi | poluzuj próg IP w ustawieniach `RateLimits` (nie wyłączaj) i polegaj na limitach per e-mail z hooka |
| Backup kończy się sukcesem, ale brakuje zdjęć | skopiowano tylko `data.db`, pominięto `storage/` | skrypt `infra/scripts/backup.sh` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md) musi kopiować cały wolumen; zweryfikuj zawartość archiwum (zadanie `D-15`) |
| Wszyscy użytkownicy wylogowani po wdrożeniu | zmieniono/utracono klucz podpisu tokenów w `pb_data` | odtwórz wolumen z backupu; klucz **musi** być w backupie |

### 7.1 Progi OTP

Wartości są kompromisem między ochroną przed spamem a dostępem pielgrzymów
dzielących jedno WiFi. Zmiana progu to zmiana migracji i testu integracyjnego,
nie ustawienie w panelu `/_/` (ADR-0002 pkt 3).

| Zakres | Próg | Egzekwuje | Skutek przekroczenia |
| --- | --- | --- | --- |
| IP — `request-otp` | 20 żądań / h | wbudowany limiter PocketBase (`RateLimits`) | `429` z `Retry-After` |
| IP — `auth-with-otp` | 30 żądań / h | wbudowany limiter PocketBase (`RateLimits`) | `429` |
| E-mail — ponowna wysyłka | 1 żądanie / 60 s | hook `B-08` (`OTP_COOLDOWN_SECONDS`) | `429` „użyj kodu z poprzedniej wiadomości" |
| E-mail — wysyłki | 5 żądań / h | hook `B-08` (`OTP_MAX_PER_HOUR`) | `429` |
| Próby wpisania kodu | 5 prób / 180 s | rdzeń PocketBase (zahardkodowane) | odrzucenie; wymagany nowy kod |

> **Uwaga:** [`auth-kontrakt.md`](auth-kontrakt.md) opisuje historyczny próg
> 40 żądań/h na IP. Wiążące dla tego runbooka są wartości z tabeli powyżej
> (20/30); rozjazd wymaga aktualizacji `auth-kontrakt.md` w ramach `R-08`.

### 7.2 Procedura „429 dla całej grupy"

Objaw: wielu pielgrzymów w jednym autokarze lub na jednej parafii dostaje `429`
przy wysyłce kodu, bo dzielą jeden publiczny adres IP.

1. **Potwierdź przyczynę:** w logach Caddy i API sprawdź, że żądania pochodzą
   z jednego IP i że to limiter IP, a nie limit per e-mail.
2. **Nie wyłączaj limitera.** Wyłączenie „na wyjazd" zostawia endpoint OTP bez
   ochrony i jest incydentem procesu.
3. **Podnieś próg czasowo w migracji** (nie w panelu): dla okna wyjazdu ustaw
   `*:requestOTP` na `100/h` i `*:authWithOTP` na `150/h`, zachowując limity
   per e-mail (1/60 s, 5/h) i limit prób 5/180 s.
4. **Wdróż i sprawdź:** 21. żądanie z tego samego IP powinno przejść; test NAT
   (dwa konta z jednego IP) musi nadal działać.
5. **Przywróć wartości po wyjeździe** nową migracją — nie edytuj migracji, która
   trafiła już na produkcję.
6. **Zapisz zmianę** w rejestrze operacyjnym i poinformuj organizatora, że
   uczestnicy powinni zalogować się przed wyjazdem, jeśli to możliwe.

```bash
# Sprawdzenie stanu migracji (log entrypointu) i restart API po wdrożeniu zmiany
docker compose logs api | Select-String -Pattern "entrypoint|migrations"
docker compose up -d --force-recreate api
```

## 8. Dostęp awaryjny do bazy

> Zweryfikowano: 2026-10-25 · 38552d8 · administrator danych

Panel `/_/` jest zablokowany publicznie. Dostęp wyłącznie przez tunel SSH:

```bash
ssh -L 8090:127.0.0.1:8090 deploy@<serwer>
# następnie w przeglądarce: http://localhost:8090/_/
```

Każde użycie panelu do ręcznej zmiany danych jest **incydentem procesu** — wynik
trzeba przepisać do migracji, inaczej zniknie przy następnym wdrożeniu.

## 9. Rotacja sekretów

> Zweryfikowano: 2026-10-25 · 38552d8 · administrator danych

Pełny inwentarz — nazwy, miejsce przechowywania, właściciel, okres rotacji, blast
radius, procedury wymiany z komendami, weryfikacja „stare nie działa", kalendarz
i rejestr rotacji — jest w [`sekrety.md`](sekrety.md). Ten dokument **nie duplikuje**
tabeli.

**Po rotacji:** sprawdź, czy stare poświadczenia nie działają. Sekret, o którym nie
wiesz, czy został unieważniony, jest sekretem aktywnym. Każdy nowy sekret wymaga
wiersza w [`sekrety.md`](sekrety.md) w tym samym Pull Requeście.

## 10. Kontakt i eskalacja

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

Role i zastępcy są zdefiniowani w [`incydenty.md`](incydenty.md) § 1; lista
nazwisk i numerów jest w menedżerze haseł zespołu, nie w repozytorium.

| Sytuacja | Rola odpowiedzialna | Zastępca | Czas reakcji |
| --- | --- | --- | --- |
| System niedostępny w trakcie pielgrzymki | koordynator incydentu (utrzymujący) + organizator | druga osoba techniczna | natychmiast |
| Podejrzenie wycieku danych | koordynator incydentu → administrator danych (Ordynariat) | zastępca koordynatora | natychmiast; zgłoszenie do organu w 72 h |
| Błąd uniemożliwiający zapis uczestnika | koordynator incydentu (utrzymujący) | druga osoba techniczna | tego samego dnia |
| Prośba o usunięcie danych | administrator danych | koordynator incydentu | 30 dni |
| Nowa podatność krytyczna | administrator systemu | koordynator incydentu | 7 dni (R-12) |
| Incydent z danymi osobowymi | administrator danych | zastępca wyznaczony pisemnie | natychmiast, procedura [`incydenty.md`](incydenty.md) |

Zasady eskalacji:

1. **Kto odbiera alert:** utrzymujący system — wszystkie alerty z § 5 trafiają do niego.
2. **Kto decyduje o rollbacku:** utrzymujący system samodzielnie, gdy awaria zaczęła się
   po wdrożeniu i restart nie pomógł (§ 12(a), § 2.4).
3. **Kto kontaktuje administratora danych:** utrzymujący system — przy każdym podejrzeniu
   wycieku oraz przed odtworzeniem backupu na produkcji (§ 4.3, § 12(e), § 12(f)).
4. **Noc i weekend:** alerty krytyczne (niedostępność, 5xx) budzą telefonem; reszta czeka
   do rana. Jeśli utrzymujący jest nieosiągalny przez 1 h, organizator dzwoni do
   administratora danych, który wyznacza zastępstwo z listy kontaktów.
5. **Deweloper** jest wzywany, gdy przyczyna leży w kodzie (nieudana migracja, błąd
   wydania) — utrzymujący przekazuje mu logi i numer wydania.

## 11. Pierwsze 10 minut po awarii w trakcie pielgrzymki

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

> Cel: w 10 minut ustalić, czy padł serwer, i dać organizatorowi komunikat. Szczegóły w § 12.

1. Potwierdź awarię: `curl -s -o /dev/null -w "%{http_code}" https://<domena>/healthz` — sukces: `200`.
2. Stan kontenerów: `docker compose ps` — sukces: wszystkie `running (healthy)`.
3. Zasoby: `df -h / && free -m` — sukces: ponad 20% wolnego miejsca i wolna pamięć.
4. Logi (ostatnie 50 linii): `docker compose logs --tail=50 caddy api` — sukces: widać przyczynę (5xx, OOM, restart).
5. Restart TYLKO jednego kontenera: `docker compose up -d <usługa>` — sukces: `healthy` w `ps`.
6. Komunikat do organizatora (kanał: telefon lub SMS; nadaje: utrzymujący): co nie działa, co robimy, kiedy następna wiadomość (za 30 min).
7. Rollback (§ 2.4), gdy padło po wdrożeniu i restart nie pomógł — decyduje utrzymujący.
8. Restore (§ 4.3), gdy baza uszkodzona albo miejsca nie da się odzyskać — decyzja z administratorem danych.

## 12. Scenariusze awarii

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

### 12.1 Serwer nie odpowiada w trakcie pielgrzymki

**Objawy:** `/healthz` nie odpowiada, uczestnicy nie mogą się zalogować, organizator zgłasza „nic się nie ładuje".

**Kroki:**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://<domena>/healthz
docker compose ps
df -h / && free -m
docker compose logs --tail=50 caddy api
docker compose up -d <usługa>   # tylko ta, która jest down/unhealthy
```

**Kryterium sukcesu:** `/healthz` zwraca `200`, a `docker compose ps` pokazuje wszystkie
kontenery `healthy`. Potwierdź jednym zapisem testowym w panelu organizatora.

**Czego nie robić:** nie restartuj całego stacka naraz (tracisz logi przyczyny),
nie zmieniaj konfiguracji „na czuja" w trakcie pielgrzymki, nie ukrywaj awarii
przed organizatorem.

### 12.2 Brak miejsca na dysku

**Objawy:** alert „poniżej 20% wolnego", błędy zapisu w logach API, backupy padają.

**Kroki:**

```bash
df -h /
du -sh /var/lib/docker/containers/* | sort -h | tail -5
docker system prune -f --volumes=false   # tylko nieużywane obrazy i sieci
ls -lt /var/backups/ordynariat/ | tail -10
# usuń backupy starsze niż retencja z § 3.2, np.:
find /var/backups/ordynariat/ -name "*.age" -mtime +7 -delete
df -h /
```

**Kryterium sukcesu:** ponad 20% wolnego miejsca i udany backup ręczny
(`./infra/scripts/backup.sh` [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)) po sprzątaniu.

**Czego nie robić:** NIE usuwaj wolumenu `pb_data`, NIE usuwaj ostatniego dobrego
backupu, NIE używaj `docker compose down -v`, NIE kasuj logów bieżącej awarii
przed diagnozą.

### 12.3 Domena wygasła albo DNS się zepsuł

**Objawy:** `curl` na IP działa, na domenę nie; przeglądarka pokazuje błąd certyfikatu
albo „nie można odnaleźć serwera"; zewnętrzny monitor krzyczy, a kontenery są zdrowe.

**Kroki:**

```bash
nslookup <domena> 8.8.8.8
curl -sk -o /dev/null -w "%{http_code}\n" https://<adres-IP>/healthz
# sprawdź datę wygaśnięcia domeny i certyfikatu:
whois <domena> | grep -i expir
echo | openssl s_client -connect <domena>:443 2>/dev/null | openssl x509 -noout -dates
```

**Kryterium sukcesu:** domena rozwiązuje się na adres serwera, certyfikat ważny,
`/healthz` przez domenę zwraca `200`. Awaryjnie (do czasu przedłużenia): dostęp
przez adres IP z tymczasowym certyfikatem + komunikat do organizatora, że adres
tymczasowy obowiązuje do odwołania.

**Czego nie robić:** nie przedłużaj domeny „na szybko" cudzą kartą bez zgody
administratora danych, nie wyłączaj wymuszania HTTPS na stałe, nie zostawiaj
dostępu po IP jako rozwiązania docelowego.

### 12.4 Nieudana aktualizacja PocketBase

**Objawy:** po wdrożeniu kontener `api` jest w pętli restartów, w logach błąd migracji
albo niezgodność schematu; smoke test pada na krokach 4–6 z § 2.5.

**Kroki:**

```bash
docker compose logs --tail=100 api
# jeśli przyczyna to wydanie, a nie dane: rollback obrazu
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/rollback.sh <poprzedni_tag> --reason "nieudane wydanie"
bash infra/scripts/smoke.sh https://<domena>
```

**Kryterium sukcesu:** stack na poprzednim tagu przechodzi pełny smoke test (§ 2.5),
a migracje z nieudanego wydania nie zostawiły połowicznego schematu (porównaj
log `[entrypoint] migracje...` ze stanem sprzed wdrożenia).

**Czego nie robić:** nie edytuj migracji, która trafiła na produkcję (napisz nową,
§ 6 pkt 5); nie odtwarzaj backupu, jeśli wystarczy rollback obrazu — backup to
ostateczność, bo cofa też dane użytkowników. Backup odtwarzaj tylko, gdy migracja
nieodwracalna uszkodziła schemat (§ 4.3, za zgodą administratora danych).

### 12.5 Backup uszkodzony

**Objawy:** alert „wiek backupu powyżej 26 h", plik podejrzanie mały, błąd odszyfrowania
albo rozpakowania, `integrity_check` zwraca coś innego niż `ok`.

**Kroki:**

```bash
ls -lh /var/backups/ordynariat/ | tail -5
age -d -i ~/.age/key.txt /var/backups/ordynariat/<plik>.age | tar -tzf - | head
mkdir -p /tmp/restore-check && tar -xzf <rozpakowany> -C /tmp/restore-check
sqlite3 /tmp/restore-check/pb_data/data.db "PRAGMA integrity_check;"
# wykonaj świeży backup ręczny:
./infra/scripts/backup.sh --label "po-wykryciu-uszkodzenia"  # [PLANOWANE — Z-17](../backlog/zadania/Z-17.md)
```

**Kryterium sukcesu:** `integrity_check` zwraca `ok`, archiwum zawiera `data.db`
i katalog `storage/`, a świeży backup ręczny przeszedł oba warianty (§ 3.2).

**Czego nie robić:** nie kasuj „podejrzanego" backupu, dopóki nie masz potwierdzonej
dobrej kopii; nie odtwarzaj produkcji z niesprawdzonego archiwum. Gdy ostatnia
dobra kopia jest starsza niż doba: natychmiast zgłoś to administratorowi danych
i wykonaj świeży backup ręczny przed jakąkolwiek operacją na bazie.

### 12.6 Wyciek sekretu

**Objawy:** sekret (klucz API, hasło, klucz SSH) trafił do repozytorium, logów albo
maila; podejrzane logowania; alert dostawcy o wycieku klucza.

**Kroki (skrót procedury R-14; pełna w rejestrze incydentów R-13):**

```bash
# 1. Unieważnij sekret u dostawcy (panel dostawcy, GitHub Secrets, authorized_keys)
# 2. Wprowadź nowy sekret na serwer (.env) i zrestartuj stack
docker compose up -d
# 3. Sprawdź, czy stary sekret nie działa (negatywny test dostępu)
```

Następnie zapisz incydent w rejestrze z [rodo.md § 10](rodo.md) (data wykrycia,
przyczyna, zakres, działania, wnioski) i zgłoś administratorowi danych
**natychmiast** — on ocenia obowiązek zgłoszenia do organu w 72 h.

**Kryterium sukcesu:** stary sekret nie działa (sprawdzone), nowy działa, wpis
w rejestrze incydentów uzupełniony, administrator danych powiadomiony.

**Czego nie robić:** nie „sprzątaj" logów przed analizą (dowody), nie commituj
poprawki zawierającej nowy sekret, nie ukrywaj wycieku — historia gita pamięta
wszystko, sekret w historii jest sekretem spalonym.

## 13. Kalendarz przeglądów

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

| Co | Jak często | Kto | Gdzie zapisujemy wynik |
| --- | --- | --- | --- |
| Test odtworzenia backupu na stagingu | kwartalnie | utrzymujący system | § 4.4 (rejestr testów odtworzenia) |
| Przegląd reguł dostępu | przy każdym wydaniu i przed sezonem pielgrzymkowym | deweloper z utrzymującym system | opis PR-a i wpis w rejestrze incydentów, jeśli znaleziono lukę |
| Rotacja sekretów | według inwentarza sekretów (R-14) | administrator danych z utrzymującym system | inwentarz sekretów poza repozytorium |
| Przegląd wydań PocketBase | miesięcznie | deweloper | issue z decyzją „aktualizujemy / zostajemy" |
| Ćwiczenie procedury incydentów | rocznie | utrzymujący system z administratorem danych | notatka z ćwiczenia u administratora danych |
| Kontrola dostępu do serwera (klucze SSH, konta) | półrocznie | utrzymujący system | lista kont na serwerze, nieuprawnione usunięte |

## 14. Ustawienia repozytorium (ochrona gałęzi master)

> Zweryfikowano: 2026-10-25 · fde1473 · utrzymujący system

Ustawienia zmienia człowiek w panelu GitHub (AGENTS.md § 3) — agent przygotowuje
instrukcję i pliki, nie klika w ustawieniach. Bezpośredni push na master jest
zabroniony; zmiany wchodzą wyłącznie przez Pull Request.

Wymagane checki (dokładnie nazwy jobów z .github/workflows/ci.yml):

- `docs`
- `api-docs`
- `lint`
- `typecheck`
- `test`
- `quality`
- `build`
- `docker`
- `integration`
- `e2e`
- `lighthouse`
- `commits`

Do włączenia w GitHubie: Require a pull request before merging, Require status
checks to pass (lista powyżej), Require branches to be up to date, zakaz force
push i usuwania gałęzi, Do not allow bypassing. Wyjątek: pierwszy commit
inicjalizujący repozytorium, wykonany przez właściciela. Zmiana nazwy joba bez
aktualizacji tej listy cicho znosi bramkę — pilnuje tego
tests/unit/ci/branch-protection.test.mjs.
