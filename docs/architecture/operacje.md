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
./infra/scripts/backup.sh                    # ZAWSZE przed zmianą
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=v0.2.0/' .env
docker compose pull
docker compose up -d
./infra/scripts/smoke.sh || ./infra/scripts/rollback.sh
```

### 2.3 Rollback

```bash
./infra/scripts/rollback.sh
# skrypt: cofa IMAGE_TAG do poprzedniego działającego wydania i podnosi stack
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
| 5 | `POST /api/collections/users/request-otp` z nieistniejącym adresem | `204` (bez ujawniania, czy konto istnieje) |
| 6 | `GET /api/collections/pilgrimages/records` | `200`, tablica (może być pusta) |
| 7 | głęboki link `/spiewnik/cokolwiek` | `200` (fallback SPA działa) |

Jeśli którykolwiek punkt zawiedzie — wdrożenie jest nieudane.

## 3. Backup

### 3.1 Co jest w wolumenie `pb_data`

| Zawartość | Dlaczego krytyczne |
| --- | --- |
| `data.db` | cała baza: użytkownicy, pielgrzymki, uczestnicy, treści |
| `data.db-wal`, `data.db-shm` | dziennik WAL — `sqlite3 .backup` obejmuje go spójnie |
| `types.d.ts` | wygenerowane typy (odtwarzalne) |
| `storage/` | przesłane pliki (zdjęcia, załączniki) — kopiowane osobno przez `rsync` |
| klucz podpisu tokenów i ustawienia | **ich utrata wylogowuje wszystkich** — dlatego kopiujemy całe `pb_data` poza `data.db` |

### 3.2 Harmonogram

| Typ | Częstotliwość | Retencja | Miejsce |
| --- | --- | --- | --- |
| Codzienny | 02:00 UTC | 7 kopii | serwer (dysk) |
| Tygodniowy | poniedziałek 02:00 UTC | 4 kopie | serwer + magazyn zewnętrzny (UE) |
| Miesięczny | 1. dzień miesiąca 02:00 UTC | 12 kopii | magazyn zewnętrzny (UE) |
| Przed wdrożeniem | przy każdym deploy | 5 ostatnich | serwer |

Rodzaj kopii wynika z daty: 1. dzień miesiąca → `monthly`, poniedziałek → `weekly`,
pozostałe dni → `daily`. Wszystkie kopie opuszczające serwer są **szyfrowane**
kluczem publicznym `age` ([`infra/age/README.md`](../../infra/age/README.md)).

> **Uwaga zweryfikowana na kodzie PocketBase 0.40.5: podkomenda `pocketbase backup`
> NIE ISTNIEJE.** Dostępne komendy to tylko `serve` i `superuser`
> (patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md)). W trybie `auto`
> `backup.sh` wykonuje **oba warianty**: snapshot `sqlite3 data.db ".backup ..."`
> oraz **Backups API** (`POST /api/backups`, spójny ZIP). Gdy API nie odpowiada,
> snapshot sqlite pozostaje ważną kopią, a ostrzeżenie trafia do logu.
> Katalog `storage/` i reszta `pb_data` są kopiowane niezależnie od trybu.

### 3.3 Backup ręczny

```bash
export PB_DATA_DIR=/var/lib/docker/volumes/pb_data/_data
export BACKUP_DEST=/var/backups/ordynariat
export PB_URL=http://127.0.0.1:8090
# dane superusera tylko na czas przebiegu (nie zapisuj ich w repo/historii)
export PB_ADMIN_EMAIL=...
export PB_ADMIN_PASSWORD=...

./infra/scripts/backup.sh --label "przed-migracja-2026-11"
ls -lh "$BACKUP_DEST" | tail -5
```

Kody wyjścia: `0` sukces, `1` błąd kopiowania (w tym brak miejsca), `2` błąd
weryfikacji (integralność/suma), `3` blokada zajęta (inny backup w toku —
nie jest błędem krytycznym).

Bez poprawnego klucza `age1...` skrypt zostawia jawny katalog i loguje ostrzeżenie.
Na produkcji ustaw `BACKUP_REQUIRE_ENCRYPTION=1` — wtedy brak klucza kończy backup
kodem `1`, zamiast zostawiać nieszyfrowane dane.

### 3.4 Zawartość jednej kopii

```
<BACKUP_DEST>/<RRRR-MM-DD_HHMM>/
  data.db            # spójny snapshot SQLite
  storage/           # pliki organizatora (rsync --delete w obrębie kopii)
  pb_data-extra/     # klucz podpisu, ustawienia, logi — bez data.db
  api-backup.zip     # tryb api/auto: oryginalny ZIP z Backups API
  manifest.json      # tryb, rodzaj, wersja aplikacji i migracji, SHA256
<BACKUP_DEST>/backup-<RRRR-MM-DD_HHMM>-<rodzaj>[-etykieta].tar.gz.age
<BACKUP_DEST>/last-backup.json
```

Po zaszyfrowaniu jawny katalog jest usuwany (`shred`, jeśli dostępny).
`last-backup.json` zawiera `finishedAt`, `sizeBytes`, `mode`, `integrityOk`,
`kind` i `archive` — z niego korzysta monitoring (§ 5).

### 3.5 Retencja

```bash
# Plan bez usuwania — uruchamiaj przed każdym przebiegiem produkcyjnym
./infra/scripts/retention.sh --dry-run

# Właściwa rotacja: 7 daily / 4 weekly / 12 monthly
./infra/scripts/retention.sh
```

Pliki spoza wzorca `backup-*.tar.gz.age` nigdy nie są usuwane. `--dry-run`
nie zmienia niczego; wynik trafia do `<BACKUP_DEST>/retention.log`.

## 4. Odtworzenie z backupu (procedura ćwiczona kwartalnie)

> **Ta procedura jest testowana raz na kwartał** (`restore-test.sh`, § 4.5).
> Nietestowany backup nie jest backupem. Wynik testu zapisujemy w § 4.4.

### 4.1 Odtworzenie na staging

```bash
# 1. Zatrzymaj stack stagingowy
docker compose -f docker-compose.staging.yml down

# 2. Odszyfruj i rozpakuj backup do katalogu danych
AGE_IDENTITY_FILE=~/.age/ordynariat.txt \
  ./infra/scripts/restore.sh /var/backups/ordynariat/backup-2026-11-01_0200-daily.tar.gz.age \
  --dest /srv/ordynariat-staging/pb_data --force

# 3. Podnieś stack
docker compose -f docker-compose.staging.yml up -d

# 4. Zweryfikuj
./infra/scripts/smoke.sh --base-url https://staging.<domena>
```

`restore.sh` odmawia użycia jako celu katalogu `/`, katalogu domowego i katalogu
repozytorium — `--force` kasuje zawartość celu. Klucz prywatny podaj przez `--key`
albo `AGE_IDENTITY_FILE`; nigdy nie umieszczaj go w repozytorium.

### 4.2 Weryfikacja po odtworzeniu (obowiązkowa)

| # | Co sprawdzić | Jak |
| --- | --- | --- |
| 1 | Liczba użytkowników | `SELECT COUNT(*) FROM users` w stosunku do stanu sprzed |
| 2 | Liczba pielgrzymek i uczestników | porównanie z manifestem/rejestrem |
| 3 | Logowanie OTP działa | wyślij kod na testowy adres |
| 4 | Pliki z `storage/` są dostępne | otwórz losowe zdjęcie z galerii pielgrzymki |
| 5 | Reguły dostępu działają | test: użytkownik A nie widzi uczestnika B |

### 4.3 Odtworzenie na produkcji (sytuacja awaryjna)

```bash
docker compose down
mv pb_data pb_data_broken_$(date +%F)
./infra/scripts/restore.sh <plik.tar.gz.age> --dest ./pb_data
docker compose up -d
./infra/scripts/smoke.sh
```

**Nie usuwaj `pb_data_broken`** przed potwierdzeniem, że odtworzenie się powiodło.

### 4.4 Rejestr testów odtworzenia

`restore-test.sh` dopisuje wiersz automatycznie (data, czas odtworzenia, liczby
rekordów, wynik). Wiersz ręczny uzupełnij o osobę wykonującą.

| Data | Wykonujący | Backup | Data backupu | Czas | Wynik |
| --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | pierwszy wpis po wdrożeniu środowiska stagingowego |

### 4.5 Kwartalny test odtworzenia

```bash
# Najnowszy backup z BACKUP_DEST, środowisko tymczasowe, sprzątanie po teście
AGE_IDENTITY_FILE=~/.age/ordynariat.txt ./infra/scripts/restore-test.sh

# Konkretny plik, bez wpisu do rejestru (np. w PR)
./infra/scripts/restore-test.sh --backup <plik.tar.gz.age> --no-record
```

Kody: `0` sukces, `1` niepowodzenie odtworzenia lub smoke testu, `2` brak klucza
prywatnego. Test nigdy nie dotyka produkcji — używa katalogu tymczasowego i
opcjonalnego `SMOKE_URL` wskazującego staging.

## 5. Monitoring

### 5.1 Cztery alerty i progi

Progi są w jednym pliku: [`infra/monitoring/thresholds.json`](../../infra/monitoring/thresholds.json).
Zmiana progu jest widoczna w diffie i nie wymaga zmiany skryptu.

| Alert | Próg | Plik/źródło |
| --- | --- | --- |
| Brak odpowiedzi `/healthz` lub `/api/health` | natychmiast (krytyczny) | `healthcheck.sh` |
| Wolne miejsce na dysku | < 15% ostrzeżenie, < 5% krytyczny | `healthcheck.sh` |
| Wiek ostatniego backupu | > 26 h albo brak `last-backup.json` (krytyczny) | `last-backup.json` |
| Błędy 5xx | > 1% żądań w logu | `/var/log/caddy/access.log` (JSON) |

Pozostałe alerty poza `healthcheck.sh` (panel, `security.yml`, zadania cykliczne):

| Co | Narzędzie | Próg alertu |
| --- | --- | --- |
| Nowa podatność krytyczna | `security.yml` / Dependabot | CVSS ? 9,0 lub `critical` |
| Zaległy raport retencyjny | `retention_reports` | raport `planned` po terminie > 24 h |
| Rozmiar `data.db` | cron | wzrost > 50% w tydzień bez wyjaśnienia |
| Nieudane wysyłki e-mail | tabela `email_messages` | > 5 w 15 min |
| Liczba żądań OTP na IP | logi limitera / Caddy | > 100/h |
| Nieudane weryfikacje OTP | `security_events` / logi | > 20/h |

```bash
# Cron co 5 minut; kod 0/1/2 = ok/ostrzeżenie/krytyczny
BACKUP_DEST=/var/backups/ordynariat \
ALERT_EMAIL=utrzymanie@example.org \
  ./infra/scripts/healthcheck.sh
```

**Odbiorca alertów:** osoba utrzymująca system — adres wpisany w `ALERT_EMAIL`
na serwerze (poza repozytorium, AGENTS.md §5). Opcjonalnie `ALERT_WEBHOOK`.
Dostawca zewnętrznego monitoringu wymaga nowego ADR-a (zakres danych, lokalizacja,
koszt); do tego czasu monitoring działa lokalnie. Alert nie zawiera danych
osobowych ani kodów OTP (ADR-0010 pkt 9).

### 5.2 Runbook: reakcja na alert

#### A. `brak odpowiedzi /healthz` (krytyczny)

1. Sprawdź kontenery: `docker compose ps` — czy `caddy` i `api` są `healthy`.
2. Sprawdź wejście: `curl -i http://127.0.0.1:8080/healthz` oraz
   `curl -i http://127.0.0.1:8090/api/health`.
3. Logi: `docker compose logs --tail=200 caddy api`.
4. Napraw: `docker compose up -d --force-recreate <usługa>`; jeśli API nie wstaje —
   sprawdź migracje i miejsce na dysku (§ 5.2 B).
5. Eskaluj: brak przywrócenia w 15 minut albo awaria w trakcie pielgrzymki →
   utrzymujący + organizator natychmiast.

#### B. `wolne miejsce` (ostrzeżenie < 15%, krytyczny < 5%)

1. `df -h`, `docker system df`, `du -sh "$BACKUP_DEST"`.
2. Plan retencji: `./infra/scripts/retention.sh --dry-run`, potem bez `--dry-run`.
3. Wyczyść stare obrazy/logi: `docker image prune -f`, rotacja logów Dockera.
4. **Nie usuwaj** najnowszej kopii ani `last-backup.json`.
5. Eskaluj: poniżej 5% natychmiast; poniżej 2% — wstrzymaj wdrożenia.

#### C. `brak backupu / backup starszy niż 26 h` (krytyczny)

1. `cat "$BACKUP_DEST/last-backup.json"` i `tail -50 /var/log/ordynariat/backup.log`.
2. Sprawdź blokadę: `fuser "$BACKUP_DEST/.backup.lock"` — jeśli trwa inny przebieg,
   poczekaj; kod `3` nie jest błędem.
3. Sprawdź miejsce (alert B) i dostęp do API: `curl -i http://127.0.0.1:8090/api/health`.
4. Uruchom ręcznie: `./infra/scripts/backup.sh --mode auto`.
   Gdy API nie odpowiada: `--mode sqlite` (albo kontener
   `infra/docker/docker-compose.backup.yml`). Bez klucza `age` backup **nie może**
   opuścić serwera — uzupełnij `infra/age/recipient.txt` i powtórz.
5. Sprawdź wynik: `manifest.json`, `PRAGMA integrity_check`, `last-backup.json`.
6. Eskaluj: brak jakiegokolwiek backupu > 48 h → utrzymujący; utrata klucza
   prywatnego `age` → natychmiast, bo wszystkie kopie są nieczytelne.

#### D. `błędy 5xx > 1%` (ostrzeżenie)

1. `grep '"status":5' /var/log/caddy/access.log | tail -50`.
2. `docker compose logs --tail=200 api` — błędy bazy, brak miejsca, limity.
3. Sprawdź ostatnie wdrożenie: jeśli 5xx zaczęły się po deployu, wykonaj rollback
   (§ 2.3).
4. Eskaluj: > 5% albo błędy dotyczą zapisu uczestnika → natychmiast.

### 5.3 Przegląd wydań PocketBase

Workflow `.github/workflows/pocketbase-watch.yml` porównuje `PB_VERSION`
z najnowszym wydaniem raz w tygodniu i publikuje różnicę w podsumowaniu.
Aktualizacja to **zmiana backendu**, nie rutynowy bump:

1. Przeczytaj informacje o wydaniu i zmiany łamiące.
2. Zaktualizuj `PB_VERSION` i `PB_SHA256` (D-02).
3. Uruchom testy integracyjne (T-06..T-09).
4. Wdróż na staging, wykonaj smoke test, dopiero potem produkcja.
5. Workflow nie tworzy issue automatycznie — treść przygotowaną w podsumowaniu
   zgłasza człowiek (AGENTS.md §3).

## 6. Migracje bazy

```bash
# Sprawdź stan
docker compose exec api /pb/pocketbase migrate up --dry-run

# Wykonaj (automatycznie przy starcie kontenera)
docker compose exec api /pb/pocketbase migrate up

# Historia
docker compose exec api /pb/pocketbase migrate history
```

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
| Migracja nie przechodzi | konflikt schematu albo brak wolumenu | `docker compose exec api /pb/pocketbase migrate history`; sprawdź czy `pb_data` jest zapisywalne |
| Wolumen `pb_data` pusty po restarcie | brak nazwanego wolumenu w compose | popraw `volumes:` i **nie** używaj `down -v` |
| Brak miejsca na dysku | logi i backupy | rotacja logów Dockera; retencja backupów (§ 3.2) |
| Użytkownik nie dostaje maila, ale API zwraca sukces | 10 nieużywanych, niewygasłych kodów dla tego adresu — PocketBase używa najstarszego rekordu i nie wysyła nowej wiadomości | sprawdź liczbę rekordów w `_otps` dla tego adresu; UI musi wymuszać cooldown 60 s; patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| 429 przy wysyłce kodu dla całej grupy naraz | wbudowany limiter kluczuje po adresie IP, a pielgrzymi dzielą jedno WiFi | poluzuj próg IP w ustawieniach `RateLimits` (nie wyłączaj) i polegaj na limitach per e-mail z hooka |
| Backup kończy się sukcesem, ale brakuje zdjęć | skopiowano tylko `data.db`, pominięto `storage/` | `backup.sh` musi kopiować cały wolumen; zweryfikuj zawartość archiwum (zadanie `D-15`) |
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
# Sprawdzenie historii migracji i restart API po wdrożeniu zmiany
docker compose exec api /pb/pocketbase migrate history
docker compose up -d --force-recreate api
```

## 8. Dostęp awaryjny do bazy

Panel `/_/` jest zablokowany publicznie. Dostęp wyłącznie przez tunel SSH:

```bash
ssh -L 8090:127.0.0.1:8090 deploy@<serwer>
# następnie w przeglądarce: http://localhost:8090/_/
```

Każde użycie panelu do ręcznej zmiany danych jest **incydentem procesu** — wynik
trzeba przepisać do migracji, inaczej zniknie przy następnym wdrożeniu.

## 9. Rotacja sekretów

Pełny inwentarz — nazwy, miejsce przechowywania, właściciel, okres rotacji, blast
radius, procedury wymiany z komendami, weryfikacja „stare nie działa", kalendarz
i rejestr rotacji — jest w [`sekrety.md`](sekrety.md). Ten dokument **nie duplikuje**
tabeli.

**Po rotacji:** sprawdź, czy stare poświadczenia nie działają. Sekret, o którym nie
wiesz, czy został unieważniony, jest sekretem aktywnym. Każdy nowy sekret wymaga
wiersza w [`sekrety.md`](sekrety.md) w tym samym Pull Requeście.

## 10. Kontakt i eskalacja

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
