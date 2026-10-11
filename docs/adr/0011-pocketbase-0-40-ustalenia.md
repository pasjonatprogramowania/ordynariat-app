# ADR-0011: Ustalenia implementacyjne PocketBase 0.40.5 (uzupełnienie ADR-0002, 0003 i 0009)

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `apps/api`, `infra/docker`, `infra/scripts`, `.env.example`, `docs/architecture/operacje.md`
- **Uzupełnia i koryguje:** [ADR-0002](0002-backend-pocketbase.md), [ADR-0003](0003-auth-email-otp.md), [ADR-0009](0009-cicd-github-actions.md)

## Kontekst

[ADR-0002](0002-backend-pocketbase.md) wybrał PocketBase, a [ADR-0003](0003-auth-email-otp.md)
opisał kontrakt logowania OTP. Oba dokumenty powstały **przed** weryfikacją zachowania
konkretnej wersji PocketBase. Weryfikacja została wykonana na kodzie źródłowym wersji
**0.40.5** (wydanie 2026-10-08) i wykazała **siedem rozbieżności** między tym, co
zakładaliśmy, a tym, co faktycznie robi narzędzie. Pełny zapis: [`docs/recon/04-backend-eval.md`](../recon/04-backend-eval.md).

Rozbieżności są istotne, bo dotyczą bezpieczeństwa (limity OTP), odtwarzalności danych
(backup) i spójności konfiguracji (wersja, ścieżka wolumenu). Zgodnie z zasadą z
[`AGENTS.md`](../../AGENTS.md) § 10.1 **zatwierdzonych ADR-ów nie edytujemy** —
stąd osobny dokument, który je uzupełnia.

### Wykryte rozbieżności

| # | Co zakładaliśmy | Co jest w 0.40.5 | Wpływ |
| --- | --- | --- | --- |
| 1 | Wersja `0.30.0` (`.env.example`) | Bieżąca stabilna to **0.40.5** | Kontrakt OTP i opcje kolekcji zmieniają się między minorami — pin był nieaktualny |
| 2 | `pocketbase backup` jako komenda CLI | W 0.40.5 istnieją tylko `serve` i `superuser`; **nie ma podkomendy `backup`** | Procedura backupu z ADR-0009 § 3 jest niewykonalna w tej postaci |
| 3 | Limity „per e-mail" (1/60 s, 5/h) | Wbudowany limiter jest **domyślnie WYŁĄCZONY** i kluczuje po **adresie IP**, nie po e-mailu | Wymagania ADR-0003 § 5 nie są spełnione „z pudełka" |
| 4 | 5 prób wpisania kodu — konfigurowalne | Limit 5 prób / 180 s jest **zahardkodowany** w rdzeniu | Nie da się go zmienić; trzeba go znać i uwzględnić w UX |
| 5 | Ścieżka wolumenu `/pb/pb_data` | Zależy od obrazu: obraz społecznościowy używa `/pb_data` | Niespójność konfiguracji, ryzyko pustego wolumenu po restarcie |
| 6 | Ponowne żądanie kodu zawsze wysyła nową wiadomość | Przy **10 nieużytych, niewygasłych kodach** PocketBase ponownie używa najstarszego rekordu i **nie wysyła nowej wiadomości** | Użytkownik może nie dostać maila, choć API zwróci sukces |
| 7 | Panel `/_/` jako narzędzie diagnostyczne | Superuser **ignoruje wszystkie reguły dostępu** | Użycie go do codziennej pracy organizatora obchodzi cały model bezpieczeństwa |

## Decyzja

**Przyjmujemy następujące ustalenia jako obowiązujące i wiążące dla implementacji.**

### 1. Przypięta wersja: PocketBase 0.40.5

`PB_VERSION=0.40.5` w `.env.example` i w `apps/api/Dockerfile`.
Wersja jest **jednym** źródłem prawdy; aktualizacja to osobne zadanie z testem
integracyjnym przepływu OTP (`A-02`) jako bramką. Nigdy `latest`.

### 2. Własny obraz Docker zamiast obrazu społecznościowego

Budujemy własny `apps/api/Dockerfile` z binarki pobranej po `PB_VERSION`,
z **weryfikacją sumy SHA256**, na bazie `alpine` przypiętej wersją. Uruchomienie:
`--http=0.0.0.0:8090`, wolumen `/pb/pb_data`.

Uzasadnienie: własny obraz (a) ujednoznacznia ścieżkę wolumenu (rozbieżność #5),
(b) daje kontrolę nad łańcuchem dostaw (brak oficjalnego obrazu PocketBase),
(c) pozwala ustawić `GOMEMLIMIT` zgodnie z limitem pamięci kontenera.

### 3. Backup bez podkomendy CLI — przez API Backups i kopię wolumenu

Ponieważ `pocketbase backup` nie istnieje, zatwierdzoną metodą jest:

1. **Backups API** PocketBase (endpoint `/api/backups`, dostęp z kontem superusera)
   — tworzy spójny ZIP katalogu danych,
2. **kopia całego wolumenu** `pb_data` (z `data.db-wal` i `storage/`)
   przy użyciu `sqlite3 .backup` + `rsync`/kopia, wykonywana przez
   `infra/scripts/backup.sh`,
3. opcjonalnie **Litestream** do ciągłej replikacji, jeśli okaże się potrzebny.

`infra/scripts/backup.sh` używa wariantu 1 **i** 2 (nadmiarowo — taniej zrobić dwie
kopie niż stracić dane). Odtworzenie: zatrzymanie kontenera, podmiana katalogu
`pb_data`, start, smoke test. Procedura jest w
[`docs/architecture/operacje.md`](../architecture/operacje.md) § 4 i **musi być
przetestowana kwartalnie**.

### 4. Limity OTP realizujemy częściowo sami

| Limit | Realizacja |
| --- | --- |
| 1 wysyłka / 60 s na e-mail | **własny hook** + licznik (cooldown także w UI) |
| 5 wysyłek / godzinę na e-mail | **własny hook** + licznik |
| 5 prób na kod / 180 s | mechanizm **wbudowany, niekonfigurowalny** — informujemy o nim w UI |
| 20 żądań / godzinę na IP | **włączyć wbudowany limiter** (`RateLimits.Enabled` + reguły dla `*:requestOTP`, `*:authWithOTP`) |

Kolejność jest istotna: limiter wbudowany działa **przed** naszym hookiem, więc
nie może być zbyt restrykcyjny dla całej instancji (blokowałby wszystkich użytkowników
jednej sieci NAT — a pielgrzymi często dzielą jedno WiFi).

### 5. Hook rejestracji przy pierwszym żądaniu kodu

`onRecordRequestOTPRequest` zakłada rekord w `users` (`role = "user"`),
jeśli adres nie istnieje. Bez tego hooka nowy użytkownik nigdy się nie zaloguje.
To **pierwszy** test integracyjny całego projektu (`A-02`).

### 6. Zachowanie przy wielu świeżych kodach — zabezpieczamy po naszej stronie

Twardy cooldown 60 s w UI i w hooku oznacza, że w praktyce nigdy nie dobijemy do
10 świeżych kodów. Dodatkowo: komunikat „użyj kodu z poprzedniej wiadomości" i
monitoring logu ostrzeżenia PocketBase.

### 7. Panel `/_/` — wyłącznie dla administratora technicznego

- Niedostępny publicznie (`respond 404` w Caddy, tunel SSH do dostępu).
- **Organizatorzy nie dostają konta superusera.** Pracują w `apps/admin` na regułach.
- Hasło superusera: długie, z menedżera haseł, rotowane co 6 miesięcy, MFA włączone.
- Każda ręczna zmiana danych w panelu = incydent procesu; wynik przepisujemy do migracji.

### 8. Healthcheck i obserwowalność

Healthcheck kontenera API: `wget -qO- http://127.0.0.1:8090/api/health`.
Smoke test po wdrożeniu sprawdza ten endpoint oraz `POST .../request-otp`
(z odpowiedzią identyczną dla istniejącego i nieistniejącego adresu).

## Konsekwencje

### Pozytywne

- Wersja, ścieżka wolumenu i obraz są jednoznaczne — koniec z „u mnie działało".
- Procedura backupu jest wykonalna i opisana na tym, co naprawdę istnieje.
- Limity OTP są rozdzielone na to, co daje narzędzie, i to, co musimy dopisać —
  żadne wymaganie bezpieczeństwa nie jest „założone".
- Wiemy o trzech twardych ograniczeniach (5 prób/180 s, 10 kodów, limiter per IP)
  zamiast odkrywać je na produkcji.

### Negatywne / koszty

- **Piszemy własne hooki na limity per e-mail** (2 liczniki + testy) — kilkanaście
  linii kodu i testy, ale to kod, którego nie mieliśmy w planie.
- Własny Dockerfile oznacza, że **aktualizacje bezpieczeństwa PocketBase zależą od nas**
  (brak automatycznych aktualizacji obrazu). Mitygacja: Dependabot nie obejmuje
  binarek — dodajemy zadanie cyklicznego przeglądu wydań PocketBase (`D-18`).
- Backup przez API wymaga konta superusera w skrypcie — kolejny sekret do zarządzania
  (klucz API zamiast hasła, ograniczony do kopii zapasowych).
- Weryfikacja SHA256 binarki to dodatkowy krok, który trzeba zaktualizować przy
  każdej zmianie wersji.

### Neutralne

- Limit 5 prób / 180 s na kod jest zgodny z naszym wymaganiem „5 prób" — przypadkowa
  zbieżność, ale oznacza, że nie musimy nic zmieniać.
- PocketBase i tak ustawia losowe hasło przy pierwszym logowaniu OTP; użytkownik go
  nie zna i nie ma ścieżki, by je poznać. Wymóg „zero haseł" dotyczy **użytkownika** —
  jest spełniony.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostać przy `0.30.0` i nie aktualizować | Wersja z 2025 roku, bez poprawek bezpieczeństwa; brak korzyści, realne ryzyko. |
| Obraz społecznościowy `ghcr.io/muchobien/pocketbase` | Wygodny, ale ścieżka wolumenu i zachowanie zależą od maintainera; brak kontroli nad SHA256 binarki. |
| Zrezygnować z limitów per e-mail (zostawić tylko IP) | Limit per IP karze wszystkich za jednego użytkownika w sieci NAT, a nie chroni przed spamowaniem z wielu adresów. Nie spełnia ADR-0003. |
| Własna implementacja całego przepływu OTP (bez wbudowanego) | Tracimy gotowy, przetestowany mechanizm; piszemy generowanie, hashowanie, porównywanie i czyszczenie kodów. Sprzeczne z ADR-0002 i ADR-0003. |
| Backup wyłącznie przez kopię wolumenu (bez API) | Kopia działającego pliku SQLite bez `.backup` może być niespójna. Robimy oba warianty. |
| Backup wyłącznie przez API | Nie obejmuje katalogu `storage/` w każdej wersji; wymaga działającego API. |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — wybór PocketBase (pkt 1, 7 uzupełnione tutaj)
- [ADR-0003](0003-auth-email-otp.md) — kontrakt OTP (§ 5, § 6 doprecyzowane tutaj)
- [ADR-0009](0009-cicd-github-actions.md) — wdrożenie (§ 3 backup skorygowany tutaj)
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — backupy i retencja
- Weryfikacja: [`docs/recon/04-backend-eval.md`](../recon/04-backend-eval.md) § 2.1, § 2.2, § 5, § 6
- Operacje: [`docs/architecture/operacje.md`](../architecture/operacje.md)
- Issues: `B-01` (obraz), `B-07`/`B-08` (hook rejestracji i limity OTP), `D-15`..`D-17` (backup, szyfrowanie, test odtworzenia), `D-18` (przegląd wydań PocketBase)
