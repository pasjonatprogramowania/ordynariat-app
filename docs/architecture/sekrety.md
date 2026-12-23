# Sekrety — inwentarz, rotacja i rejestr

> **Dokument obowiązkowy dla każdego sekretu.** Realizuje zadanie
> [`R-14`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-14--rotacja-sekretów-inwentarz-kalendarz-weryfikacja)
> i uzupełnia [`operacje.md`](operacje.md) § 9. **Ten plik nie zawiera wartości
> sekretów** — wyłącznie nazwy, miejsca przechowywania i procedury.
>
> **Zasada wiążąca:** każdy nowy sekret wprowadzony przez inne zadanie (R-02, R-03,
> R-10, C-01, C-03, D-08, D-12) **musi** dostać wiersz w tym dokumencie w tym samym
> Pull Requeście. Sekret bez wiersza w inwentarzu jest sekretem niezarządzanym.

## 1. Inwentarz

| Nazwa | Przechowywanie | Właściciel (rola) | Okres rotacji | Blast radius | Procedura wymiany | Weryfikacja „stare nie działa" | Ostatnia rotacja | Następna rotacja |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hasło superusera PocketBase (`PB_ADMIN_PASSWORD`) | menedżer haseł zespołu + `.env` na serwerze (compose wymaga jej przy każdym starcie) | administrator systemu | 6 mies. i po każdej zmianie personelu | pełny dostęp do bazy z pominięciem reguł dostępu | § 4.1 | § 4.1 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `PB_ENCRYPTION_KEY` | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po podejrzeniu | odszyfrowanie ustawień PocketBase, w tym danych SMTP; możliwość wysyłki w imieniu systemu | § 4.2 | § 4.2 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| Klucz podpisu tokenów PocketBase (w `pb_data/data.db`) | `pb_data` na serwerze + backup; wartość w menedżerze haseł | administrator systemu | 12 mies. lub natychmiast po incydencie | podszycie się pod dowolnego użytkownika; rotacja wylogowuje wszystkich | § 4.3 | § 4.3 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `SMTP_PASSWORD` | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po podejrzeniu | wysyłka wiadomości z domeny systemu, phishing, zużycie limitu | § 4.4 | § 4.4 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `MAIL_API_KEY` | `.env` na serwerze + panel dostawcy + menedżer haseł | administrator systemu | 12 mies. lub po podejrzeniu | wysyłka wiadomości i zużycie planu w imieniu systemu | § 4.4 | § 4.4 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `CONSENT_IP_PEPPER` (w `.env.example`: `OTP_IP_SALT`) | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po incydencie | odwrócenie skrótów IP z limitów OTP i opinii oraz częściowa re-identyfikacja | § 4.5 | § 4.5 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `OTP_IP_SALT` | j.w. — ta sama wartość co `CONSENT_IP_PEPPER`; docelowo jedna nazwa | administrator systemu | 12 mies. lub po incydencie | j.w. | § 4.5 | § 4.5 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| Klucz prywatny `age` do backupów | offline (menedżer haseł + kopia poza serwerem); publiczny klucz w skrypcie backupu | administrator systemu + osoba backupu | 24 mies. | odszyfrowanie **wszystkich** backupów | § 4.6 | § 4.6 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `DEPLOY_SSH_KEY` | GitHub Secrets + menedżer haseł; klucz publiczny w `authorized_keys` serwera | administrator systemu | 12 mies. lub po zmianie personelu | wdrożenie i wykonanie poleceń na serwerze | § 4.7 | § 4.7 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| Token odczytu raportów DMARC (`DMARC_REPORT_TOKEN`) | menedżer haseł + konto dostawcy raportów | administrator systemu | 12 mies. | odczyt raportów agregowanych (adresy IP, wyniki uwierzytelnienia) | § 4.8 | § 4.8 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `GHCR_TOKEN` | GitHub Secrets + menedżer haseł | administrator systemu | 12 mies. | publikacja lub podmiana obrazów w rejestrze (łańcuch dostaw) | § 4.9 | § 4.9 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| Token feedu iCal (`pilgrimages.ical_token`) | baza PocketBase (pole rekordu pielgrzymki) | organizator pielgrzymki | 12 mies. lub po incydencie | dostęp do publicznego feedu planu; rotacja unieważnia subskrypcję | § 4.11 | § 4.11 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `VAPID_PRIVATE_KEY` | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po incydencie | wysyłka powiadomień push w imieniu aplikacji; rotacja unieważnia subskrypcje | § 4.12 | § 4.12 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `VAPID_PUBLIC_KEY` (klucz publiczny, jawny) | `.env` + `VITE_VAPID_PUBLIC_KEY` w buildzie frontendu | administrator systemu | razem z parą VAPID | podmiana klucza publicznego bez zgodności z prywatnym psuje subskrypcje | § 4.12 | § 4.12 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `PB_WORKER_PASSWORD` | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po zmianie personelu | konto techniczne workera czyta i zapisuje `push_outbox` oraz usuwa martwe subskrypcje | § 4.13 | § 4.13 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `CHAT_E2EE_KEK_V1` (ADR-0120) | `.env` na serwerze + menedżer haseł, osobno od kopii bazy | administrator systemu | tylko po incydencie | razem z bazą lub jej kopią pozwala otworzyć kopie kodów odzyskiwania, a przez nie historię szyfrowanego czatu; po utracie klucza nie działa automatyczne odzyskiwanie istniejących kopii, zostają passkey, kod QR i kod z kartki | § 4.15 (sama zamiana klucza **nie** zabezpiecza starych kopii) | § 4.15 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `LIVE_MASS_SECRET` (ADR-0105) | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po incydencie | podrobienie tokenu nadawcy (nadawanie własnego dźwięku do wszystkich słuchaczy) i biletów słuchaczy; rotacja unieważnia aktywne tokeny i bilety | wygeneruj nową wartość (`openssl rand -hex 32`), zmień w `.env`, zastosuj `$DC up -d --wait api`, nadawca pobiera nowy token | stary token nadawcy odrzucany przez `source-auth` (403) | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `ICECAST_SOURCE_PASSWORD`, `ICECAST_RELAY_PASSWORD`, `ICECAST_ADMIN_PASSWORD` (ADR-0105) | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po incydencie | hasło admina: panel Icecasta (rozłączanie słuchaczy i źródła); hasła źródła/przekaźnika są losowe i nieużywane przez nadawcę (ten loguje się tokenem z API) | nowe losowe wartości w `.env`, zastosuj `$DC up -d --wait icecast` (restart nie czyta `.env` ponownie) | stare hasło admina odrzucane przez `/admin/` Icecasta (401) | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `PB_MEDIA_WORKER_PASSWORD` | `.env` na serwerze + menedżer haseł | administrator systemu | 12 mies. lub po zmianie personelu | konto techniczne konwersji nagrań czyta oczekujące `recordings` i oryginały oraz zapisuje wynik konwersji | § 4.13 | § 4.13 | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `GOOGLE_CLOUD_API_KEY` (ADR-0110) | wyłącznie aplikacja nadawcy (magazyn sekretów systemu / env lokalny przy testach); nigdy w repo, API ani aplikacji pielgrzyma | administrator systemu / operator nadawcy | 12 mies. lub po podejrzeniu wycieku | wywołania Google Cloud Speech-to-Text i Text-to-Speech (ograniczone w GCP do obu API; limit budżetu i alert po stronie GCP) | wygeneruj nowy klucz ograniczony do Speech/TTS w konsoli GCP, wpisz w nadawcy, unieważnij stary klucz | wywołanie `speech:recognize` / `text:synthesize` starym kluczem zwraca `401`/`403` | brak wpisów | do ustalenia przy pierwszym wdrożeniu |
| `GEMINI_API_KEY` (ADR-0110) | wyłącznie aplikacja nadawcy (magazyn sekretów systemu / env lokalny przy testach); nigdy w repo, API ani aplikacji pielgrzyma | administrator systemu / operator nadawcy | 12 mies. lub po podejrzeniu wycieku | wywołania Gemini API (STT/MT/TTS) i zużycie limitu projektu AI Studio / GCP | wygeneruj nowy klucz w Google AI Studio, wpisz w nadawcy, usuń stary klucz w panelu | wywołanie `generateContent` starym kluczem zwraca `401`/`403` | brak wpisów | do ustalenia przy pierwszym wdrożeniu |

**Uwaga o nazwach:** `CONSENT_IP_PEPPER` i `OTP_IP_SALT` oznaczają tę samą sól
skrótu adresu IP. W `.env.example` występuje `OTP_IP_SALT`; w zadaniu `R-02`
używana jest nazwa `CONSENT_IP_PEPPER`. Do czasu ujednolicenia konfiguracji
traktujemy je jako jeden sekret i rotujemy razem.

## 2. Zasady ogólne

1. **Wartości sekretów nie trafiają do repozytorium, dokumentacji, issue, czatu,
   zrzutów ekranu ani logów.** Wyjątkiem jest `.env.example`, który zawiera wyłącznie
   puste wartości lub znaczniki `ZMIEŃ-MNIE`.
2. **Nie logujemy sekretów.** `echo` z `${{ secrets.X }}` w workflow to wyciek
   w trwałym logu CI.
3. **Sekret, o którym nie wiesz, czy został unieważniony, jest sekretem aktywnym.**
   Po każdej rotacji wykonaj weryfikację „stare nie działa".
4. **Rotacja wymaga backupu** (`D-15`) i wpisu w rejestrze (§ 5).
5. **Rotacja klucza podpisu tokenów wylogowuje wszystkich**: planuj ją poza pielgrzymką.
   Rotacja `PB_ENCRYPTION_KEY` wymaga krótkiej przerwy w działaniu API (§ 4.2).
6. **Zmiana w GitHub Secrets to operacja na zdalnym repozytorium** — agent
   przygotowuje polecenia, a wykonuje je człowiek (AGENTS.md § 3).

**`PB_ADMIN_PASSWORD` zostaje w `.env` serwera**: compose wymaga jej przy każdym
starcie, a entrypoint ustawia z niej hasło superusera. Zmiana tylko w panelu `/_/`
jest cofana przy następnym starcie; rotacja to nowa wartość w `.env` i w menedżerze
haseł, potem `up -d --wait api` (§ 4.1).

## 3. Kalendarz rotacji

Data następnej rotacji = data ostatniej rotacji + okres z § 1. Brak wpisu oznacza,
że rotacja jeszcze się nie odbyła — nie jest to błąd, dopóki sekret nie jest
używany produkcyjnie. Skrypt `scripts/check-secrets.mjs` (zadanie `R-14`) ma
blokować build, gdy data następnej rotacji minie.

| Sekret | Okres | Ostatnia rotacja | Następna rotacja | Status |
| --- | --- | --- | --- | --- |
| Hasło superusera PocketBase | 6 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `PB_ENCRYPTION_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| Klucz podpisu tokenów | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `SMTP_PASSWORD` / `MAIL_API_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `CONSENT_IP_PEPPER` / `OTP_IP_SALT` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| Klucz `age` | 24 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `DEPLOY_SSH_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| Token DMARC | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `GHCR_TOKEN` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| Token feedu iCal (`pilgrimages.ical_token`) | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `VAPID_PRIVATE_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `VAPID_PUBLIC_KEY` | razem z parą VAPID | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `PB_WORKER_PASSWORD` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `PB_MEDIA_WORKER_PASSWORD` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `GOOGLE_CLOUD_API_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |
| `GEMINI_API_KEY` | 12 mies. | brak wpisów | do ustalenia przy pierwszym wdrożeniu | OCZEKUJE |

## 4. Procedury wymiany

Poniższe komendy są wzorcem dla serwera Linux z `docker compose` w `/srv/ordynariat`.
Wartości sekretów wpisuj wyłącznie w `.env` na serwerze lub w menedżerze haseł.

### 4.1 Hasło superusera PocketBase

`PB_ADMIN_PASSWORD` zostaje w `.env` serwera na stałe: compose wymaga jej przy
każdym starcie (`${PB_ADMIN_PASSWORD:?...}`), a entrypoint przy każdym starcie
ustawia z niej hasło superusera (`superuser upsert`). Zmiana hasła tylko
w panelu `/_/` jest cofana przy następnym starcie kontenera.

```bash
# 1. Nowe hasło: min. 16 znaków, inne niż adres e-mail (32+ zalecane)
openssl rand -base64 24

# 2. Zapisz je w menedżerze haseł i wpisz do .env serwera jako PB_ADMIN_PASSWORD

# 3. Zastosuj - entrypoint ustawi hasło superusera:
docker compose --env-file .env -f infra/docker/docker-compose.yml up -d --wait api
```

**Weryfikacja:** panel `/_/` przyjmuje nowe hasło, a stare jest odrzucane. Tunel do
panelu: [operacje.md § 8](operacje.md#8-dostęp-awaryjny-do-bazy). Panel `/_/` nie
jest dostępny publicznie.

### 4.2 `PB_ENCRYPTION_KEY`

Klucz musi mieć **dokładnie 32 znaki** (`apps/api/docker-entrypoint.sh` odrzuca inną długość).
`openssl rand -hex 16` daje 32 znaki. Wartość base64 ma 44 znaki i nie przejdzie.

PocketBase trzyma ustawienia w wierszu `settings` tabeli `_params` i szyfruje je tym kluczem.
Z innym kluczem API nie wystartuje: kod wyjścia 1 i `cipher: message authentication failed`.
Bez klucza: `invalid settings db data or missing encryption key ""`.

Dlatego przy zatrzymanym API skrypt `infra/scripts/rotate-pb-encryption-key.mjs` odszyfrowuje ustawienia
starym kluczem i zapisuje je nowym. Nic innego w bazie się nie zmienia, a hasła SMTP i S3 zostają.
Polecenia uruchamiaj z katalogu repozytorium na serwerze. Przerwa w działaniu trwa tyle, co restart API.

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Backup przed zmianą
./infra/scripts/backup.sh --label "przed-rotacja-pb-encryption-key"

# 2. Nowy klucz (32 znaki). Zapisz go w menedżerze haseł OBOK starego
export PB_ENCRYPTION_KEY_NEW="$(openssl rand -hex 16)"; echo "$PB_ENCRYPTION_KEY_NEW"

# 3. Zatrzymaj API i przeszyfruj ustawienia (stary klucz skrypt bierze z .env)
$DC stop api && $DC run --rm -T --no-deps -e PB_ENCRYPTION_KEY_NEW --entrypoint node api \
  --input-type=module - < infra/scripts/rotate-pb-encryption-key.mjs
```

Poczekaj na „Ustawienia zaszyfrowane nowym kluczem”. Wtedy wpisz nowy klucz do `.env` jako `PB_ENCRYPTION_KEY`
i dopiero uruchom API:

```bash
$DC up -d --wait api && unset PB_ENCRYPTION_KEY_NEW
```

Gdy krok 3 kończy się linią `BŁĄD: ...`, to uruchomienie nic nie zmieniło w bazie. Zostaw stary klucz w `.env`
i uruchom API. Wyjątek: krok 3 udał się już wcześniej (np. zerwało połączenie). Wtedy nie powtarzaj go,
tylko wpisz do `.env` klucz z tamtego uruchomienia.

Staging ma osobny wolumen i plik: ustaw `PB_DATA_DIR` jak w `infra/scripts/deploy.sh`, a `DC` na
`docker compose --env-file .env.staging -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.staging.yml`,
i wpisz klucz do `.env.staging`.

**Poczta:** ustawienia SMTP zostają w bazie. Jeśli w `.env` są `SMTP_*`, hook i tak stosuje je
przy pierwszym żądaniu kodu OTP po starcie (ADR-0119).

**Sesje:** użytkownicy pozostają zalogowani, bo ten klucz nie podpisuje tokenów. Superużytkownik loguje się
ponownie, bo każdy start kontenera ustawia jego hasło z `.env`, a to unieważnia jego tokeny.

**Weryfikacja:** `$DC ps api` pokazuje `healthy`, a testowy kod OTP dochodzi na skrzynkę.
API ze starym kluczem nie wystartuje (`cipher: message authentication failed`).

**Wycofanie bez utraty danych:** `export PB_ENCRYPTION_KEY_NEW="<stary klucz>"`, powtórz krok 3,
wpisz stary klucz do `.env` i uruchom API. Przywracanie całego backupu zostaw na wypadek uszkodzenia bazy:
kasuje wszystko, co zapisano po backupie (zapisy, zgody, czat).

**Stary klucz** trzymaj w menedżerze haseł, dopóki istnieją backupy sprzed rotacji. Backup nie zawiera klucza,
a baza z backupu otworzy się tylko kluczem z dnia jego wykonania.

**Dowód (2026-12-22):** skrypt sprawdzono na PocketBase 0.40.5 lokalnie i w obrazie API: rotacja, start z nowym
kluczem, odmowa startu ze starym, wycofanie. Test `tests/unit/pb-encryption-key-docs.test.mjs` pilnuje skryptu
i długości klucza. Całej procedury z `docker compose` na serwerze jeszcze nie wykonano.

### 4.3 Klucz podpisu tokenów PocketBase

Tokeny sesji PocketBase są podpisane kluczem rekordu (`tokenKey` w `pb_data/data.db`).
Sam restart albo odtworzenie kontenera API nikogo nie wylogowuje: klucz w bazie się nie
zmienia. Wylogowanie wszystkich wymaga nowych wartości `tokenKey`, ustawianych przy
**zatrzymanym** API skryptem `infra/scripts/revoke-all-sessions.mjs`.

Polecenia uruchamiaj z katalogu repozytorium na serwerze:

```bash
cd /srv/ordynariat
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Backup przed zmianą — klucz jest w pb_data/data.db
./infra/scripts/backup.sh --label "przed-rotacja-token-key"
```

```bash
# 2. Zatrzymaj API i unieważnij sesje (skrypt w kontenerze api, przez stdin)
$DC stop api && $DC run --rm -T --no-deps --entrypoint node api \
  --input-type=module - < infra/scripts/revoke-all-sessions.mjs
```

Poczekaj na linię `Unieważniono sesje: users N, _superusers M, push_worker K, media_worker L. Teraz uruchom api.`. Wtedy uruchom API i zrestartuj workery:

```bash
$DC up -d --wait api && $DC restart push-worker media-worker
```

Restart workerów jest potrzebny, bo `push-worker` loguje się ponownie dopiero po błędzie, a PocketBase na unieważniony token odpowiada `200` z pustą listą — bez tego powiadomienia przestałyby przychodzić po cichu.

**Weryfikacja:** stary token sesji zwraca `401`; nowe logowanie OTP działa; liczba
aktywnych sesji spada do zera. **Skutek:** wszyscy użytkownicy są wylogowani
(także ty w panelu `/_/`) — zaplanuj rotację poza pielgrzymką i po backupie.

Gdy skrypt kończy się linią `BŁĄD: ...`, w bazie nic się nie zmieniło: uruchom API
(`$DC up -d --wait api`) i znajdź przyczynę.

### 4.4 `SMTP_PASSWORD` / `MAIL_API_KEY`

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Unieważnij stary klucz w panelu dostawcy poczty
# 2. Utwórz nowy klucz o minimalnych uprawnieniach (tylko wysyłka)
# 3. Wstaw nową wartość do .env na serwerze
$DC up -d --force-recreate api

# 4. Wyślij testowy kod OTP i sprawdź email_messages
```

**Weryfikacja:** stary klucz zwraca `401`/`403` u dostawcy; nowy wysyła wiadomość;
`email_messages` ma status `sent`; w logach nie ma kodu OTP ani pełnego adresu.

### 4.5 `CONSENT_IP_PEPPER` / `OTP_IP_SALT`

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Nowa sól
openssl rand -base64 32

# 2. Wstaw do .env (jedna wartość dla obu nazw) i zrestartuj API
$DC up -d --force-recreate api

# 3. Sprawdź, że nowa sól daje inny skrót dla tego samego testowego IP
node -e "const c=require('crypto');console.log(c.createHash('sha256').update('203.0.113.10'+process.env.CONSENT_IP_PEPPER).digest('hex'))"
```

**Weryfikacja:** nowy skrót różni się od skrótu policzonego starą solą. **Uwaga:** rotacja
zeruje okna limitów liczonych po skrócie IP — zapisz decyzję
w rejestrze rotacji. Nie loguj soli ani skrótu razem z identyfikatorem użytkownika.

### 4.6 Klucz `age` do backupów

```bash
# 1. Nowa para kluczy (klucz prywatny poza serwerem)
age-keygen -o age-key-2026.txt

# 2. Klucz publiczny wpisz do konfiguracji backupu (BACKUP_AGE_RECIPIENT)
# 3. Zrób nowy backup i sprawdź odszyfrowanie nowym kluczem
age -d -i age-key-2026.txt /var/backups/ordynariat/<nowy-backup>.age > /dev/null
```

**Weryfikacja:** nowy klucz odszyfrowuje nowy backup; stary klucz **nie** odszyfrowuje
nowego backupu, ale nadal odszyfrowuje backupy z okresu retencji. Stary klucz usuń
dopiero po wygaśnięciu najstarszego backupu, który go wymaga.

### 4.7 `DEPLOY_SSH_KEY`

```bash
# 1. Nowy klucz wdrożeniowy
ssh-keygen -t ed25519 -C "deploy@ordynariat" -f deploy_key_2026

# 2. Dodaj klucz publiczny na serwerze
ssh deploy@<serwer> 'cat >> ~/.ssh/authorized_keys' < deploy_key_2026.pub

# 3. Wstaw klucz prywatny do GitHub Secrets jako DEPLOY_SSH_KEY
# 4. Wykonaj testowe wdrożenie na tagu
# 5. Usuń stary klucz publiczny z authorized_keys
```

**Weryfikacja:** `ssh -i deploy_key_2026 deploy@<serwer> true` działa; stary klucz
zwraca `Permission denied`. Nie commituj klucza prywatnego.

### 4.8 Token odczytu raportów DMARC

```bash
# 1. Unieważnij stary token w panelu dostawcy raportów DMARC
# 2. Utwórz nowy token tylko do odczytu
# 3. Wstaw do menedżera haseł i konfiguracji zadania pobierającego raporty
```

**Weryfikacja:** stary token zwraca `401`; nowy pobiera raport agregowany; w raporcie
nie ma pełnych adresów e-mail (tylko metadane). Token nie trafia do repo.

### 4.9 `GHCR_TOKEN`

```bash
# 1. Unieważnij stary token/personal access token w GitHubie
# 2. Utwórz nowy z zakresem packages: read/write (tylko jeśli publikujesz obrazy)
# 3. Wstaw do GitHub Secrets jako GHCR_TOKEN
# 4. Uruchom workflow publikacji obrazów
```

**Weryfikacja:** `docker login ghcr.io` starym tokenem kończy się błędem; nowy token
pozwala na `docker pull`/`push`; obrazy mają nowy tag.

### 4.10 `RETENTION_REPORT_TO` (wycofany)

Wycofany w #507: czystka danych po pielgrzymce ([ADR-0085](../adr/0085-brak-samoobslugowej-edycji-i-usuwania-konta.md)) nie tworzy raportu ani nie wysyła e-maila, więc sekret nie istnieje. Zmienną można usunąć z `.env` na serwerze.

### 4.11 Token feedu iCal (`pilgrimages.ical_token`)

Token nie jest zmienną środowiskową — to pole rekordu pielgrzymki (min. 32 znaki,
unikalne). Rotacja dotyczy jednej pielgrzymki i nie wymaga restartu API.

```bash
# 1. Nowa wartość tokenu (32 znaki [a-z0-9])
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"

# 2. Zapisz nową wartość w rekordzie pielgrzymki (panel / API)
# 3. Sprawdź, że stary adres feedu zwraca 404, a nowy link działa
```

**Weryfikacja:** stary adres feedu zwraca `404`; nowy link działa; użytkownicy
zostali poinformowani, że muszą dodać subskrypcję ponownie.

### 4.12 `VAPID_PRIVATE_KEY`

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Nowa para kluczy VAPID
npx web-push generate-vapid-keys

# 2. Klucz prywatny do .env, publiczny do VITE_VAPID_PUBLIC_KEY
# 3. Przebuduj frontend i zrestartuj push-worker
$DC up -d --force-recreate push-worker
```

**Weryfikacja:** stary klucz powoduje błąd `401`/`403` u dostawcy push; nowy klucz
wymaga ponownej subskrypcji użytkownika. Rotacja unieważnia wszystkie subskrypcje —
poinformuj użytkowników. Brak kluczy oznacza funkcję wyłączoną (worker pozostaje
bezczynny), nie błąd startu aplikacji.

### 4.13 `PB_WORKER_PASSWORD`

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Nowe hasło w .env na serwerze (PB_WORKER_PASSWORD). Nie w repo.
# 2. Zrestartuj API — entrypoint zakłada/aktualizuje konto w kolekcji
#    push_worker (bez superuprawnień), potem worker:
$DC up -d --force-recreate api push-worker
```

**Weryfikacja:** w logach API `[entrypoint] konto workera gotowe`; w logach
workera brak `401`; stare hasło nie loguje się do `push_worker`; konto nie ma
dostępu do `_superusers` (S-09). Worker czyta i zapisuje `push_outbox` oraz
usuwa martwe `push_subscriptions` na podstawie reguł kolekcji - **nie** jest
superuserem.

Analogicznie rotuje się `PB_MEDIA_WORKER_PASSWORD` (ADR-0069): nowe hasło w
`.env`, potem `docker compose --env-file .env -f infra/docker/docker-compose.yml up -d --force-recreate api media-worker`.
Worker loguje się do kolekcji `media_worker` i widzi tylko `recordings` oraz
`recording_sources`.

Jeśli `PB_WORKER_PASSWORD` było wcześniej hasłem superusera, **zrotuj też
`PB_ADMIN_PASSWORD`** (nowa wartość w `.env` + restart API). Entrypoint robi
`superuser upsert`, więc stare poświadczenie superusera przestaje działać.

### 4.14 Wycofane: `CLOUDFLARE_API_TOKEN` i `AI_SETTINGS_ENCRYPTION_KEY` (ADR-0125)

Serwer nie używa już tych sekretów. Jeśli były ustawione, unieważnij token w panelu Cloudflare
(My Profile -> API Tokens -> Revoke) i usuń obie zmienne z `.env` na serwerze.
Unieważnij też token zapisany dawniej w panelu organizatora, najlepiej przed wdrożeniem migracji
`1751011200_drop_ai_provider_settings.js`: usuwa ona z bazy także maskę, po której można go rozpoznać.
Token do wgrywania modeli na R2 trzyma się tylko w środowisku użytkownika ([operacje.md](operacje.md) § 15).

### 4.15 `CHAT_E2EE_KEK_V1`

Ten klucz wymienia się tylko po incydencie. Sama zamiana nie wystarcza: stare kopie zostają
w bazie i nadal otwierają się **starym** kluczem. Dlatego kasujemy je przy zatrzymanym API.

**Najpierw dowody:** wykonaj krok 2 z [`incydenty.md`](incydenty.md) i przejdź dalej dopiero
po linii `DOWODY OK`. Ten krok zapisuje logi i kopię bazy, które poniższe kroki zmieniają.

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Zatrzymaj API i skasuj kopie zaszyfrowane starym kluczem:
$DC stop api && $DC run --rm -T --no-deps --entrypoint node api --input-type=module - <<'JS'
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('/pb/pb_data/data.db')
const { changes } = db
  .prepare("UPDATE chat_key_backups SET auto_blob = '', auto_recovery_enabled = 0 WHERE auto_blob != ''")
  .run()
console.log(`Skasowano kopie: ${changes}.`)
JS
```

Poczekaj na linię `Skasowano kopie: N.` i uruchom ten sam blok jeszcze raz: musi wypisać
`Skasowano kopie: 0.` Bez tej linii nic się nie skasowało. Znajdź przyczynę i nie uruchamiaj API.

```bash
# 2. Wygeneruj nowy klucz:
openssl rand -hex 32
```

Wpisz nową wartość do `.env` jako `CHAT_E2EE_KEK_V1` i do menedżera haseł. Dopiero potem:

```bash
# 3. Uruchom API z nowym kluczem:
$DC up -d --wait api
```

**Weryfikacja:** API działa, a w jego logach nie ma `UWAGA: brak CHAT_E2EE_KEK_V1`.
**Skutek:** automatyczne odzyskiwanie wraca u każdej osoby dopiero po zresetowaniu przez nią
kluczy czatu. Do tego czasu działają passkey, kod QR i awaryjny kod.

**Powiadom użytkowników:** kto miał automatyczną kopię, zwykle nigdy nie widział awaryjnego
kodu, bo aplikacja go wtedy nie pokazuje. Niech na telefonie z odblokowanym czatem otworzy
„Bezpieczeństwo czatu” i zapisze ten kod. Inaczej po utracie telefonu straci historię czatu.

Jeśli razem z kluczem mogła wyciec baza lub jej kopia zapasowa, zapisanie kodu nie wystarczy:
traktuj kody i historię czatu jako ujawnione i poproś o reset kluczy czatu. Stary klucz otwiera
też kopie w dawnych backupach, dopóki nie minie ich termin przechowywania.

## 5. Rejestr rotacji

| Data (UTC) | Sekret | Osoba (rola) | Wynik weryfikacji „stare nie działa" | Uwagi |
| --- | --- | --- | --- | --- |
| — | brak wpisów | — | — | — |

Wpis jest dowodem. Brak wpisu po rotacji oznacza, że rotacja się nie odbyła.
Rejestr nie zawiera wartości sekretów ani pełnych adresów e-mail.

## 6. Procedura awaryjna (podejrzenie wycieku)

1. **Unieważnij** sekret u dostawcy lub w systemie, którego dotyczy (revoke). To nie dotyka kontenerów.
2. **Zabezpiecz dowody** przed jakimkolwiek `up` ([`incydenty.md`](incydenty.md) krok 2):
   każde `up` po zmianie `.env` odtwarza kontener i kasuje jego logi.
3. **Wygeneruj** nowy sekret i wdróż go natychmiast — nie czekaj na okno serwisowe:
   nowa wartość do `.env` serwera i wdrożenie według procedury **tego** sekretu (§ 4.x
   i tabela w § 1). `$DC`, `sudo -i` i `cd /srv/ordynariat` są z § 4. `PB_ENCRYPTION_KEY`
   wyłącznie według § 4.2 — nowa wartość w `.env` i `up` zatrzymuje API; `ICECAST_*`
   wymaga odtworzenia usługi `icecast`, `VAPID_*` — `push-worker`, `PB_WORKER_PASSWORD`
   — `api` i `push-worker`, a `PB_MEDIA_WORKER_PASSWORD` — `api` i `media-worker`; nie tylko `api`.
4. **Unieważnij wszystkie sesje** (§ 4.3), jeśli podejrzenie dotyczy klucza podpisu
   tokenów, sesji lub bazy danych.
5. **Sprawdź `access_logs`** pod kątem nietypowych dostępów i eksportów.
6. **Wpisz zdarzenie** do rejestru incydentów ([`incydenty.md`](incydenty.md) § 5)
   i wykonaj post-mortem w 14 dni.

**`PB_ADMIN_PASSWORD`:** nowa wartość do `.env` serwera i menedżera haseł, potem
`$DC up -d --wait api` (§ 4.1) — sama zmiana w panelu `/_/` nie wystarcza.

**Zasada:** wyciek nie czeka na okno serwisowe. Powstrzymanie ma pierwszeństwo
przed porządkami, ale zabezpieczenie dowodów ma pierwszeństwo przed rotacją, jeśli
rotacja zatarłaby ślad.

## 7. Powiązane dokumenty

- [`operacje.md`](operacje.md) § 9 — skrót i odesłanie do tego inwentarza
- [`incydenty.md`](incydenty.md) — procedura naruszenia i rejestr
- [`poczta.md`](poczta.md) — sekrety poczty i token DMARC
- [`rodo.md`](rodo.md) § 9 — transfer i blokada produkcji
- [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) pkt 9 — sekrety poza repo i logami
- [ADR-0012](../adr/0012-powiadomienia-push.md) § 9 — klucze VAPID
