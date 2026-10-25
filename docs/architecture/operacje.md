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
| Liczba żądań OTP na IP | logi limitera / Caddy | > 100/h |
| Nieudane weryfikacje OTP | `security_events` / logi | > 20/h |
| Nowa podatność krytyczna | `security.yml` / Dependabot | CVSS ≥ 9,0 lub `critical` |
| Zaległy raport retencyjny | `retention_reports` | raport `planned` po terminie > 24 h |
| Rozmiar `data.db` | cron | wzrost > 50% w tydzień bez wyjaśnienia |

**Kanał alertów:** e-mail na adres utrzymującego + (opcjonalnie) powiadomienie na telefon.
Alert bez odbiorcy jest bezużyteczny — adres musi być aktualny (zadanie `D-18`).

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
