# Changelog

> Format [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/).
> Wersjonowanie [SemVer](https://semver.org/lang/pl/) (`MAJOR.MINOR.PATCH`).
> Każdy wpis to krótkie zdanie po polsku + numer zadania albo issue.
> Generator szkicu: `node scripts/changelog.mjs --from <tag> --to HEAD`
> (szkic zawsze poprawia człowiek przed commitem).
> Kontrola: `node scripts/check-changelog.mjs` — każdy tag `v*` musi mieć wpis.

Kolejność sekcji w każdym wpisie: Zmiany niekompatybilne, Dodane, Zmienione,
Poprawione, Bezpieczeństwo, Wydajność.

<!-- RELEASES:START -->

## [Niewydane]

### Dodane

- Szyfrowanie end-to-end treści czatu: AES-256-GCM per wiadomość, klucze pokoi opakowane kluczem publicznym członka, kopia klucza prywatnego chroniona kodem odzyskiwania (ADR-0060, #349).

### Zmienione

- Zgoda na wizerunek jest wymagana do zapisu; treść klauzuli i wersja zgody (`2026-12-14-v2`) zaktualizowane (#456).
- Serwer odrzuca jawny tekst wiadomości czatu; stare wiadomości są oznaczone „Sprzed szyfrowania”. Powiadomienia push mają ogólną treść „Nowa wiadomość”.
- Quasar podniesiony do 2.36.0 w aplikacjach i pakiecie UI (#369).

### Poprawione

- Zapis na pielgrzymkę: polskie komunikaty walidacji i przewijanie do pierwszego błędu (#401).
- Zapis na pielgrzymkę: ponowienie po błędzie listy pielgrzymek i neutralny komunikat kolejki (#401).
- Zgody przy zapisie: tekst 16 px i link klauzuli 44 px wysokości (#401).

### Bezpieczeństwo

- Treść czatu jest nieczytelna dla serwera, bazy i kopii zapasowych. Załączniki zostają jawne do osobnego zadania.

## [0.1.0] — 2026-10-25

Pierwsze spójne wydanie po przebudowie repozytorium w monorepo: backend,
logowanie OTP, panel organizatora, PWA offline, budżety wydajności, CI
i dokumentacja startowa.

### Dodane

- Migracje 14 kolekcji PocketBase z bramką i testami integracyjnymi (B-03).
- Hooki OTP, walidacje, rejestr dostępu i dane startowe (seed).
- Logowanie kodem OTP na e-mail z wbudowanym limiterem per IP (B-02).
- Reguły dostępu: uczestnik widzi własny rekord, organizator — rekordy swojej pielgrzymki (B-06).
- Eksport uczestników do CSV (B-14).
- Aplikacja pielgrzyma na Quasarze z prawdziwym API.
- Biblioteka współdzielona i klient API: typy domenowe, repozytoria per kolekcja.
- Szkielet panelu organizatora: guard roli i kontekst pielgrzymki.
- Tabela uczestników i edycja rekordu (E3-04, E3-05).
- Panel CRUD: pielgrzymki, grupy, treści, plan, punkty mapy, użytkownicy, zgody i wnioski o usunięcie danych (E3-06–E3-14, Z-12).
- Tryb offline PWA: kolejka zapisów w IndexedDB i ekran powiadomienia o nowej wersji (Z-13).
- Manifest PWA, budżety wydajności i odroczony start aplikacji (Z-14).
- Onboarding i przewodniki dokumentacyjne (N-01, N-02).

### Zmienione

- Przebudowa repozytorium w monorepo npm workspaces (apps/packages/infra/docs).
- Quasar jako wspólny framework UI obu aplikacji.

### Poprawione

- Pomiary wydajności po budżetach Z-14.
- Scalanie zmian panelu organizatora po Z-11.

### Bezpieczeństwo

- Limiter OTP per IP z limitem prób i wysyłek [brak ID].

### Wydajność

- Leniwe ładowanie banerów aktualizacji i trybu offline.
- Budżety wydajności i Lighthouse CI jako bramka (Z-14).

### Migracje i rollback

- Migracje w zakresie: `1751000000`–`1751000500` (kolekcje, reguły dostępu, panel administratora).
- **Rollback kodu nie cofa migracji** — po wycofaniu obrazu baza zachowuje nowy schemat.
- Backup bazy przed każdym wdrożeniem jest obowiązkowy.

---

## Czego nie wpisujemy

- Wewnętrznych refaktorów bez wpływu na użytkownika.
- Surowej listy commitów — changelog to nie `git log`.
- Danych osobowych, pełnych adresów e-mail i wewnętrznych adresów.
- Szczegółów podatności przed wydaniem poprawki.
