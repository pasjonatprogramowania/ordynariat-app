# Incydenty i naruszenia ochrony danych (art. 33–34 RODO)

> **Dokument operacyjny.** Procedura jest wykonalna tylko wtedy, gdy role, komendy
> i szablony są gotowe **przed** incydentem. Ten dokument realizuje zadanie
> [`R-13`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-13--procedura-reagowania-na-incydenty-art-3334)
> i rozwija [`rodo.md`](rodo.md) § 10.
>
> **Zastrzeżenie:** to nie jest opinia prawna. Decyzję o zgłoszeniu do organu
> nadzorczego podejmuje administrator danych; w razie wątpliwości zgłasza się
> naruszenie, a nie milczy.

## 1. Role i zastępcy

Lista nazwisk i numerów telefonów jest przechowywana w **menedżerze haseł zespołu**
(poza repozytorium). W tym dokumencie są wyłącznie role — repo nie zawiera danych
osobowych.

| Funkcja | Rola | Zastępca | Odpowiedzialność |
| --- | --- | --- | --- |
| Koordynator incydentu | osoba utrzymująca system | druga osoba techniczna | prowadzi procedurę, zabezpiecza dowody, zwołuje decyzję, prowadzi rejestr |
| Administrator danych (decydent) | Ordynariat Polowy WP | osoba pisemnie wyznaczona przez administratora | decyduje o zgłoszeniu do organu i zawiadomieniu osób, zatwierdza zamknięcie |
| Wsparcie techniczne | druga osoba techniczna | koordynator | pomaga w powstrzymaniu, analizie logów i odtworzeniu z backupu |
| Komunikacja z osobami | administrator danych | koordynator | wysyła zawiadomienia i odpowiada na pytania |
| Inspektor ochrony danych (IOD) | nie wyznaczono | — | kontakt przez administratora danych |

**Zasada zastępstwa:** procedura musi działać, gdy koordynator jest na trasie bez
zasięgu. Zastępca przejmuje wszystkie jego czynności, w tym dostęp do panelu `/_/`
przez tunel SSH i do menedżera haseł.

## 2. Zasada pierwszych 72 godzin

1. Termin **72 godzin** liczy się od **stwierdzenia naruszenia**, nie od momentu,
   w którym do niego doszło (art. 33 ust. 1 RODO). Nie da się „przesunąć" terminu
   brakiem reakcji.
2. Termin biegnie **również w nocy, w weekend i w trakcie pielgrzymki**.
3. Osoba, która wykryła zdarzenie, **natychmiast** informuje koordynatora (albo
   zastępcę) — także poza godzinami pracy.
4. **Najpierw dowody, potem porządki.** Żadna rotacja, czyszczenie ani odtwarzanie
   backupu nie może rozpocząć się przed zabezpieczeniem dowodów. Wyjątkiem jest
   powstrzymanie dalszego wycieku.
5. Jeżeli w 72 godzinach nie da się ustalić pełnego zakresu, zgłoszenie i tak jest
   wysyłane z dostępnymi informacjami; brakujące dane uzupełnia się później.
6. Każda decyzja — także „nie zgłaszamy" — jest zapisywana w rejestrze z datą,
   godziną UTC i uzasadnieniem.

## 3. Kroki procedury

### Krok 1 — Powstrzymanie

Cel: zatrzymać dalszy wyciek, nie niszcząc dowodów.

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# 1. Zatrzymaj ruch, jeśli wyciek trwa (Caddy jest jedynym wejściem publicznym)
$DC stop caddy

# 2. Alternatywa punktowa: zablokuj podejrzany adres IP na firewallu
#    (reguła zależy od konfiguracji serwera — nie zgaduj, użyj runbooka hostingu)

# 3. Unieważnij wszystkie sesje przez rotację klucza podpisu tokenów
#    Procedura: docs/architecture/sekrety.md § 4.3
$DC up -d --force-recreate api
```

Panel `/_/` przy zablokowanym koncie otwiera się przez tunel SSH:
[`operacje.md` § 8](operacje.md#8-dostęp-awaryjny-do-bazy) (port 8090 nie jest
wystawiony na hoście).

Jeśli podejrzany jest sekret (klucz API, hasło SMTP, klucz wdrożeniowy), wykonaj
rotację awaryjną z [`sekrety.md`](sekrety.md) § 6. Nie czekaj na okno serwisowe.

**Nie usuwaj** podejrzanych rekordów ani kont przed zabezpieczeniem dowodów.

### Krok 2 — Zabezpieczenie dowodów

Cel: zamrozić stan, zanim cokolwiek zostanie zmienione.

Cały krok wykonuj jako root: zaloguj się raz `sudo -i`, potem `cd /srv/ordynariat`
(katalog repozytorium). Katalog dowodów tworzy root, więc zwykłe konto nie zapisze do niego.

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
export EVID="/var/evidence/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$EVID"

# Logi kontenerów (Caddy i API) — pełne okno podejrzenia
$DC logs --since 48h api   > "$EVID/api.log"   2>&1
$DC logs --since 48h caddy > "$EVID/caddy.log" 2>&1

# Spójna kopia bazy z wolumenu pb_data (tylko odczyt; ta sama metoda co backup.sh)
# Wolumen pb_data na hoście to /var/lib/docker/volumes/pb_data/_data.
sqlite3 /var/lib/docker/volumes/pb_data/_data/data.db ".backup '$EVID/data.db'"

# Rejestr dostępu do danych osobowych — z kopii, nie z żywej bazy
sqlite3 "$EVID/data.db" \
  "SELECT created, user, pilgrimage, action, record_count FROM access_logs ORDER BY created DESC LIMIT 5000;" \
  > "$EVID/access_logs.csv"

# Sumy kontrolne — dowód, że dowody nie zostały zmienione
sha256sum "$EVID"/* > "$EVID/SHA256SUMS"
```

Wymagania:

1. Zapisuj **znaczniki czasu UTC** i nie zmieniaj nazw plików dowodowych.
2. Dowody przechowuj zaszyfrowane i udostępniaj wyłącznie administratorowi danych
   i koordynatorowi.
3. Nie wklejaj dowodów do issue, czatu ani e-maila — zawierają dane osobowe.
4. Kopia bazy jest dowodem, a nie backupem produkcyjnym; nie podstawiaj jej pod
   działający system bez decyzji administratora.

### Krok 3 — Ocena ryzyka

Wypełnij tabelę; wynik decyduje o obowiązku zgłoszenia i zawiadomienia osób.

| Pytanie | Odpowiedź | Wpływ na ryzyko |
| --- | --- | --- |
| Jakie kategorie danych? | zwykłe / szczególnej kategorii (art. 9) / dane finansowe / dostępowe | dane art. 9 podnoszą ryzyko |
| Ile osób? | liczba albo przedział | większa liczba = większy wpływ |
| Czy dane były zaszyfrowane lub nieczytelne? | tak / nie / częściowo | szyfrowanie obniża ryzyko |
| Czy da się zidentyfikować osoby? | tak / nie / przy dodatkowych danych | identyfikacja podnosi ryzyko |
| Czy dane trafiły do osób nieuprawnionych? | tak / nie / nie wiadomo | „nie wiadomo" traktujemy ostrożnie |
| Czy istnieje ryzyko szkody (finansowej, reputacyjnej, bezpieczeństwa)? | niskie / średnie / wysokie | wysokie = zawiadomienie osób |
| Czy naruszenie trwa? | tak / nie | trwałe = natychmiastowe powstrzymanie |

**Skala:** niskie / średnie / wysokie. Brak danych do oceny nie zwalnia z terminu
72 godzin — zgłoszenie idzie z zastrzeżeniem, że ocena jest wstępna.

### Krok 4 — Decyzja o zgłoszeniu do organu (72 h)

Decyzję podejmuje **administrator danych** po konsultacji z koordynatorem.

| Sytuacja | Decyzja | Dokument |
| --- | --- | --- |
| Ryzyko wysokie albo nie da się wykluczyć | zgłoś do UODO | szablon zgłoszenia, data i godzina UTC |
| Ryzyko mało prawdopodobne, brak wpływu na osoby | nie zgłaszaj | wpis w rejestrze z uzasadnieniem |
| Brak pełnych informacji w 72 h | zgłoś z dostępnymi informacjami | uzupełnienie po ustaleniu zakresu |

Zgłoszenie zawiera: opis naruszenia, kategorie i przybliżoną liczbę osób, kategorie
danych, możliwe skutki, środki podjęte i planowane, dane kontaktowe administratora
danych. Nie wpisuj do zgłoszenia danych osobowych uczestników — wystarczą
identyfikatory i liczby.

**Zapis w rejestrze:** data i godzina decyzji (UTC), kto decydował, treść decyzji,
data zgłoszenia, numer zgłoszenia.

### Krok 5 — Zawiadomienie osób

Jeżeli ryzyko dla praw i wolności osób jest **wysokie**, administrator danych
zawiadamia osoby bez zbędnej zwłoki (art. 34 RODO). Użyj szablonu
[`incydenty/_szablon-zawiadomienia-osoby.md`](incydenty/_szablon-zawiadomienia-osoby.md).

Wymagania:

1. Język prosty — odbiorcy mają 30–70 lat i nie znają żargonu prawnego.
2. Napisz: co się stało, jakie dane, co zrobiliśmy, co może zrobić osoba, gdzie
   szukać informacji.
3. Nie ujawniaj danych innych osób ani szczegółów, które umożliwią kolejny atak.
4. Kanał: e-mail na adres z rejestru, a gdy to niemożliwe — telefon lub list.
5. Zapisz datę i godzinę wysłania oraz liczbę osób.

Jeżeli osoby nie są zawiadamiane, wpisz do rejestru uzasadnienie (np. dane były
zaszyfrowane, a klucz nie został ujawniony).

### Krok 6 — Post-mortem i zamknięcie

W ciągu **14 dni** od zamknięcia powstrzymywania koordynator przygotowuje
post-mortem według szablonu
[`incydenty/_szablon-post-mortem.md`](incydenty/_szablon-post-mortem.md).

Wymagania:

1. Oś czasu: wykrycie → powstrzymanie → dowody → decyzja → zawiadomienie → zamknięcie.
2. Przyczyna źródłowa — nie „błąd człowieka", tylko dlaczego system na to pozwolił.
3. Zadanie naprawcze z numerem issue i terminem; bez issue incydent nie może zostać
   zamknięty.
4. Weryfikacja poprawki testem, który **failuje** przed poprawką.
5. Wpis do rejestru z datą zamknięcia.

**Twardy limit:** incydent otwarty dłużej niż **90 dni** bez zadania naprawczego
blokuje zamknięcie i wymaga eskalacji do administratora danych.

## 4. Źródła detekcji

| Źródło | Przykład | Kto reaguje | Czas reakcji |
| --- | --- | --- | --- |
| Alerty monitoringu (`D-18`, `R-08`) | 5xx, wzrost żądań OTP, nieudane logowania | koordynator | 15 min |
| Analiza logów (`R-05`) | pełny e-mail, kod OTP lub token w logu | koordynator | 1 h |
| Skan podatności (`R-12`) | krytyczna podatność wykorzystana lub aktywnie exploitowana | koordynator | natychmiast |
| Zgłoszenie użytkownika | „dostałem cudze dane", „nie zamawiałem kodu" | administrator danych → koordynator | tego samego dnia |
| Audyt reguł dostępu (`R-11`) | scenariusz penetracyjny ujawnił dane innej pielgrzymki | koordynator | tego samego dnia |
| Backup i odtwarzanie (`D-17`) | brak backupu, niespójna kopia, nieudany restore | koordynator | tego samego dnia |

## 5. Rejestr incydentów

Kolumny są wymagane przez zadanie `R-13`. Każdy wpis musi mieć datę wykrycia,
ocenę ryzyka, a przy „zgłoszono: tak" — datę zgłoszenia. Rejestr zawiera dane
osobowe (kto, co, kiedy) — dostęp wyłącznie dla administratora danych
i koordynatora, retencja 24 miesiące.

| Data wykrycia (UTC) | Data wystąpienia (UTC) | Opis | Kategorie danych | Liczba osób | Ryzyko | Zgłoszono do organu (data) | Poinformowano osoby (data) | Działania | Zadanie naprawcze (issue) | Data zamknięcia |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| — | — | brak incydentów | — | — | — | — | — | — | — | — |

## 6. Rejestr ćwiczeń

Ćwiczenie tabletop wykonujemy **raz w roku**, przed sezonem pielgrzymkowym.
Wpis „brak ćwiczenia" jest uczciwy; nie wpisujemy ćwiczenia, którego nie było.

| Data | Typ | Scenariusz | Uczestnicy (role) | Czas do decyzji o zgłoszeniu | Wnioski | Status |
| --- | --- | --- | --- | --- | --- | --- |
| — | tabletop | „Lista uczestników pielgrzymki dostępna publicznie przez błędną regułę dostępu" | koordynator, zastępca, administrator danych | — | — | **BRAK ĆWICZENIA** — scenariusz przygotowany, ćwiczenie do wykonania przed produkcją |

**Scenariusz do przeprowadzenia:** w kopii bazy wyłącz jedną regułę `participants`,
potwierdź dostęp do cudzego rekordu, wypełnij szablony i rejestr, **nie wysyłając
nic na zewnątrz**. Zmierz czas od wykrycia do decyzji o zgłoszeniu — musi być
krótszy niż 72 h. Wynik wpisz do tabeli powyżej.

## 7. Szablony

- [`incydenty/_szablon-zgloszenia.md`](incydenty/_szablon-zgloszenia.md) — wpis do rejestru
  i zgłoszenie do organu
- [`incydenty/_szablon-zawiadomienia-osoby.md`](incydenty/_szablon-zawiadomienia-osoby.md) —
  zawiadomienie osoby, której dane dotyczą
- [`incydenty/_szablon-post-mortem.md`](incydenty/_szablon-post-mortem.md) — analiza
  po incydencie i zadania naprawcze

## 8. Powiązane dokumenty

- [`rodo.md`](rodo.md) § 10 — podsumowanie obowiązków i odesłanie do tego dokumentu
- [`operacje.md`](operacje.md) § 10 — eskalacja i kontakty
- [`sekrety.md`](sekrety.md) § 6 — rotacja awaryjna sekretów
- [`poczta.md`](poczta.md) — incydent dostawcy poczty i dostarczalności
- [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) — odpowiedzialność i ryzyka
- [ADR-0009](../adr/0009-cicd-github-actions.md) — sekrety i wdrożenia
