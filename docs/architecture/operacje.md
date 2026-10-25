# Operacje — wdrożenie, backup, odzyskiwanie

> Runbook dla osoby utrzymującej system. Każda procedura jest **wykonywalna** —
> jeśli czegoś tu nie ma, to znaczy, że procedura nie istnieje i trzeba ją dopisać.
> Realizuje [ADR-0009](../adr/0009-cicd-github-actions.md) i [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).

## 1. Porty i adresy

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

### 2.1 Wdrożenie standardowe (z CI)

```bash
# 1. Utwórz tag — to uruchamia workflow deploy
git tag -a v0.2.0 -m "Wydanie 0.2.0"
git push origin v0.2.0     # WYMAGA ZGODY CZŁOWIEKA
```

Workflow (`.github/workflows/deploy.yml`) wykonuje po kolei:

1. build obrazów i push do `ghcr.io` z tagami `sha-<krótki>` i `v0.2.0`,
2. **backup bazy** (`infra/scripts/backup.sh`),
3. SSH na serwer: `docker compose pull && docker compose up -d`,
4. **smoke test** (`infra/scripts/smoke.sh`),
5. przy niepowodzeniu smoke testu — **automatyczny rollback** do poprzedniego tagu.

### 2.2 Wdrożenie ręczne (awaryjne)

```bash
ssh deploy@<serwer>
cd /srv/ordynariat
docker login ghcr.io                       # obraz prywatny; token z packages:read
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/deploy.sh v0.2.0
```

`deploy.sh` sam wykonuje backup (przez `infra/scripts/backup.sh`), czeka na
obrazy w ghcr.io (maks. 10 min), zmienia `IMAGE_TAG`, robi `pull`/`up -d`,
czeka na healthcheck i uruchamia smoke test. Brak backupu = kod 2 i brak zmian.

### 2.3 Rollback

```bash
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/rollback.sh v0.1.0 --reason "regresja po v0.2.0"
# skrypt: sprawdza obraz i migracje, zmienia IMAGE_TAG, podnosi stack,
# robi smoke test; przy błędzie przywraca wersję sprzed rollbacku.
```

**Rollback kodu nie cofa migracji bazy.** Migracje muszą być zgodne wstecz
(dodaj pole → wypełnij → dopiero w kolejnym wydaniu usuwaj stare). Jeśli wydanie
zawiera migrację nieodwracalną, rollback wymaga odtworzenia backupu — patrz § 4.

### 2.4 Smoke test — co dokładnie sprawdza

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

### 2.5 Środowiska

| Środowisko | Plik compose | Domena | Sekrety | Dane |
| --- | --- | --- | --- | --- |
| local | `docker-compose.yml` + `docker-compose.override.yml` | `http://localhost:8080` | `.env` (lokalny) | fikstury demo |
| staging | `docker-compose.yml` + `docker-compose.staging.yml` | `staging.<domena>`, Basic Auth | `STAGING_*` | wyłącznie fikstury `example.com` |
| production | `docker-compose.yml` | `<domena>`, HTTPS | `DEPLOY_*` | dane rzeczywiste uczestników |

Staging: osobny projekt compose (`ordynariat-staging`), osobne wolumeny,
`SEED_ON_START=true` i Basic Auth + `X-Robots-Tag: noindex`. **Zakaz kopiowania
bazy produkcyjnej na staging** — nawet zanonimizowanej (ADR-0018).

### 2.6 Rejestr wdrożeń i rollbacków

| Data | Wersja | Kto | Smoke | Rollback | Powód |
| --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | pierwszy wpis po wdrożeniu |

`deploy.sh` i `rollback.sh` wypisują linię `ROLLBACK|data|z_tag|na_tag|powód|wynik`,
którą człowiek wkleja do tabeli. Rollback obrazu nie cofa migracji bazy — patrz § 6.

## 3. Backup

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
> Skrypt `infra/scripts/backup.sh` wykonuje oba. Kopia z dnia jest uznana za udaną
> tylko wtedy, gdy **oba** warianty się powiodły.

### 3.3 Backup ręczny przed ryzykowną operacją

```bash
./infra/scripts/backup.sh --label "przed-migracja-2026-11"
ls -lh /var/backups/ordynariat/ | tail -5
```

## 4. Odtworzenie z backupu (procedura ćwiczona kwartalnie)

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
./infra/scripts/smoke.sh --base-url https://staging.<domena>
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
./infra/scripts/smoke.sh
```

**Nie usuwaj `pb_data_broken`** przed potwierdzeniem, że odtworzenie się powiodło.

### 4.4 Rejestr testów odtworzenia

| Data | Osoba | Backup | Wynik | Uwagi |
| --- | --- | --- | --- | --- |
| — | — | — | — | pierwszy wpis po wdrożeniu środowiska stagingowego |

## 5. Monitoring

| Co | Narzędzie | Próg alertu |
| --- | --- | --- |
| Dostępność `/healthz` | zewnętrzny uptime monitor | 2 nieudane próby z rzędu |
| Miejsce na dysku | cron + skrypt | < 20% wolnego |
| Wiek ostatniego backupu | cron + skrypt | > 26 h |
| Błędy 5xx w API | logi Caddy | > 10 w 5 min |
| Nieudane wysyłki e-mail | tabela `email_messages` | > 5 w 15 min |
| Rozmiar `data.db` | cron | wzrost > 50% w tydzień bez wyjaśnienia |

**Kanał alertów:** e-mail na adres utrzymującego + (opcjonalnie) powiadomienie na telefon.
Alert bez odbiorcy jest bezużyteczny — adres musi być aktualny (zadanie `D-18`).

## 6. Migracje bazy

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

Skrypt analizuje sekcje `up` plików `apps/api/migrations/*.js` i blokuje
usunięcie pola/kolekcji oraz zmianę typu pola. To heurystyka — przy wątpliwości
decyduje człowiek (AGENTS.md § 13 pkt 2). Zasady pisania migracji:
`apps/api/migrations/README.md`.

**Zasady:**
1. Migracja uruchamia się automatycznie przy starcie kontenera — nie trzeba jej wywoływać ręcznie na produkcji.
2. Migracja musi być **idempotentna** i przechodzić na **czystej** bazie (test `T-06`).
3. Zmiany nieodwracalne (usunięcie pola/kolekcji) rozkładamy na dwa wydania.
4. Migracja, która nie przechodzi na czystej bazie, **blokuje merge** w CI.
5. **Nigdy** nie edytujemy migracji, która trafiła już na produkcję — piszemy nową.

## 7. Częste problemy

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
| Brak miejsca na dysku | logi i backupy | rotacja logów Dockera; retencja backupów (§ 3.2) |
| Użytkownik nie dostaje maila, ale API zwraca sukces | 10 nieużywanych, niewygasłych kodów dla tego adresu — PocketBase używa najstarszego rekordu i nie wysyła nowej wiadomości | sprawdź liczbę rekordów w `_otps` dla tego adresu; UI musi wymuszać cooldown 60 s; patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| 429 przy wysyłce kodu dla całej grupy naraz | wbudowany limiter kluczuje po adresie IP, a pielgrzymi dzielą jedno WiFi | poluzuj próg IP w ustawieniach `RateLimits` (nie wyłączaj) i polegaj na limitach per e-mail z hooka |
| Backup kończy się sukcesem, ale brakuje zdjęć | skopiowano tylko `data.db`, pominięto `storage/` | `backup.sh` musi kopiować cały wolumen; zweryfikuj zawartość archiwum (zadanie `D-15`) |
| Wszyscy użytkownicy wylogowani po wdrożeniu | zmieniono/utracono klucz podpisu tokenów w `pb_data` | odtwórz wolumen z backupu; klucz **musi** być w backupie |

## 8. Dostęp awaryjny do bazy

Panel `/_/` jest zablokowany publicznie. Dostęp wyłącznie przez tunel SSH:

```bash
ssh -L 8090:127.0.0.1:8090 deploy@<serwer>
# następnie w przeglądarce: http://localhost:8090/_/
```

Każde użycie panelu do ręcznej zmiany danych jest **incydentem procesu** — wynik
trzeba przepisać do migracji, inaczej zniknie przy następnym wdrożeniu.

## 9. Rotacja sekretów

| Sekret | Kiedy rotować | Jak |
| --- | --- | --- |
| Hasło konta superadministratora PocketBase | co 6 miesięcy i po każdej zmianie personelu | panel `/_/` przez tunel SSH |
| Klucz API dostawcy e-mail | co 12 miesięcy lub po podejrzeniu | panel dostawcy + `.env` + restart |
| Klucz SSH wdrożeniowy | co 12 miesięcy | nowy klucz, aktualizacja sekretu `DEPLOY_SSH_KEY` w GitHubie, usunięcie starego z `authorized_keys` |
| Klucz szyfrowania backupów (`age`) | co 24 miesiące | nowy klucz, stare backupy pozostają odszyfrowywalne starym |

**Po rotacji:** sprawdź, czy stare poświadczenia nie działają. Sekret, o którym nie
wiesz, czy został unieważniony, jest sekretem aktywnym.

## 10. Kontakt i eskalacja

| Sytuacja | Kto | Czas reakcji |
| --- | --- | --- |
| System niedostępny w trakcie pielgrzymki | utrzymujący + organizator | natychmiast |
| Podejrzenie wycieku danych | utrzymujący → administrator danych (Ordynariat) | natychmiast, zgłoszenie do organu nadzorczego w 72 h |
| Błąd uniemożliwiający zapis uczestnika | utrzymujący | tego samego dnia |
| Prośba o usunięcie danych | administrator danych | 30 dni |

## 11. Ustawienia repozytorium (ochrona gałęzi master)

Ustawienia zmienia człowiek w panelu GitHub (AGENTS.md § 3) — agent przygotowuje
instrukcję i pliki, nie klika w ustawieniach. Bezpośredni push na master jest
zabroniony; zmiany wchodzą wyłącznie przez Pull Request.

Wymagane checki (dokładnie nazwy jobów z `.github/workflows/ci.yml`):

- `lint`
- `typecheck`
- `test`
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
`tests/unit/ci/branch-protection.test.mjs`.
