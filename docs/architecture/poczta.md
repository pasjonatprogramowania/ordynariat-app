# Poczta e-mail — decyzja o dostawcy, DNS i szablon OTP

> **BLOKADA PRODUKCJI.** Dostawcy zostali wybrani ([ADR-0119](../adr/0119-dostawca-poczty-otp.md)),
> ale umowa powierzenia przetwarzania z Brevo nie została podpisana,
> a rekordy SPF/DKIM/DMARC nie zostały wdrożone. Do czasu uzupełnienia tabeli w § 1
> i podpisania umowy **produkcja nie startuje** (zadanie
> [`R-10`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-10--dostawca-e-mail-zgodny-z-rodo-spf-dkim-dmarc-umowa-powierzenia),
> [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) pkt 10,
> [`rodo.md`](rodo.md) § 9).

## 1. Decyzja o dostawcy

**Status: dostawca wybrany przez właściciela ([ADR-0119](../adr/0119-dostawca-poczty-otp.md)); umowa powierzenia przetwarzania z Brevo NIE podpisana; produkcja zablokowana do jej podpisania.** Podpisania umowy nie wykonuje agent AI. Poniższa tabela jest listą kontrolną; wiersze „wartość u dostawcy" i „dowód" wypełnia osoba podejmująca decyzję po otrzymaniu dokumentów. Nie wpisujemy numeru umowy ani daty podpisania, dopóki umowa nie istnieje.

**Wybrani dostawcy ([ADR-0119](../adr/0119-dostawca-poczty-otp.md)):** SadaSend
(`smtp.sadasend.com`, port 587, STARTTLS) na środowiskach testowych i staging oraz
Brevo (`smtp-relay.brevo.com`, port 587, STARTTLS) na produkcji — oba przez SMTP
(`SMTP_MODE=smtp`). Na SadaSend wysyłamy wyłącznie na skrzynki testowe zespołu,
bez danych pielgrzymów; na kluczu w panelu SadaSend ustaw listę dozwolonych odbiorców. **Produkcja jest zablokowana do podpisania umowy powierzenia
z Brevo** (wiersz „umowa powierzenia przetwarzania" pozostaje **NIE PODPISANO**).

| Kryterium (ADR-0010 pkt 10) | Wymaganie | Wartość u dostawcy | Dowód |
| --- | --- | --- | --- |
| Lokalizacja przetwarzania | UE albo ważne standardowe klauzule umowne (SCC) | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA — link do dokumentacji lub umowy |
| Umowa powierzenia przetwarzania | podpisana **przed** uruchomieniem produkcji | **NIE PODPISANO** | DO UZUPEŁNIENIA — numer umowy, data, miejsce przechowywania oryginału |
| Wykorzystanie danych do trenowania modeli | zakazane | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA — zapis w umowie lub DPA |
| Region serwerów | wskazywany w konfiguracji | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA — dokumentacja panelu dostawcy |
| Logi dostarczalności | retencja i możliwość eksportu | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA — dokumentacja panelu |
| Kanał wysyłki | SMTP **lub** API transakcyjne | SMTP | — |
| Limit planu | pokrywa szczyt w dniu wyjazdu (§ 7) | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA — cennik lub panel |

**Zasada:** brak wiersza „umowa powierzenia — podpisana: TAK + data" oznacza, że
wdrożenie produkcyjne jest zablokowane. Nie zastępuj tego zdania deklaracją
„umowa w przygotowaniu".

## 2. Warianty wysyłki

| Wariant | Zalety | Ograniczenia | Wymagane zmienne | Fallback |
| --- | --- | --- | --- | --- |
| SMTP (`SMTP_MODE=smtp`) | natywna obsługa w PocketBase, brak własnego hooka | brak zdarzeń dostarczenia poza odpowiedzią SMTP; jakość zależy od dostawcy | `SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_FROM_NAME` | brak |
| API transakcyjne (`SMTP_MODE=api`) | zdarzenia dostarczenia, lepsza diagnoza odrzuceń, zwykle lepsza dostarczalność | wymaga hooka `onMailerRecordOTPSend` i testu integracyjnego; brak oficjalnego przykładu w PocketBase 0.40.5 | `MAIL_API_KEY`, `MAIL_REGION`, `MAIL_FROM`, `MAIL_FROM_NAME` oraz SMTP jako fallback | SMTP przy błędzie HTTP; wpis `failed` w `email_messages` |

> **Wariant API (`SMTP_MODE=api`) jest planowany, nie zaimplementowany.** Runtime
> (`apps/api/hooks/onRecordRequestOTPRequest.pb.js`) obsługuje wyłącznie SMTP;
> `MAIL_API_KEY`/`MAIL_REGION` nie są odczytywane. Nie ustawiaj `SMTP_MODE=api`
> na produkcji do czasu wdrożenia hooka i testu integracyjnego.

Wybrany wariant wpisujemy do `.env` na serwerze. `PB_ENCRYPTION_KEY` jest wymagany
w obu wariantach — bez niego ustawienia poczty w bazie nie są szyfrowane, a jego
utrata oznacza utratę konfiguracji SMTP ([`sekrety.md`](sekrety.md) § 4.2).

## 3. Wymagane zmienne środowiskowe

| Zmienna | Wariant | Wymagana | Znaczenie |
| --- | --- | --- | --- |
| `SMTP_MODE` | oba | tak | `smtp` albo `api` |
| `SMTP_HOST` | SMTP i fallback | tak w SMTP | nazwa serwera SMTP dostawcy |
| `SMTP_PORT` | SMTP i fallback | tak w SMTP | zwykle `587` (STARTTLS) |
| `SMTP_TLS` | SMTP i fallback | nie | `true` = TLS od początku (port 465), `false` = STARTTLS (port 587), puste = wybór po porcie (465 → `true`, inny → `false`); SadaSend i Brevo: `false` (ADR-0119) |
| `SMTP_USERNAME` | SMTP i fallback | tak w SMTP | nazwa konta SMTP |
| `SMTP_PASSWORD` | SMTP i fallback | tak w SMTP | sekret — wpis w [`sekrety.md`](sekrety.md); puste przy tym samym serwerze i koncie zostawia hasło zapisane w PocketBase, więc klucz wycofuje się u dostawcy, nie przez wyczyszczenie zmiennej |
| `MAIL_API_KEY` | API | tak w API | sekret — wpis w [`sekrety.md`](sekrety.md) |
| `MAIL_REGION` | API | zalecana | region przetwarzania wymagany przez ADR-0010 pkt 10 |
| `MAIL_FROM` | oba | tak | adres nadawcy z **własnej** domeny, np. `noreply@<domena>` |
| `MAIL_FROM_NAME` | oba | tak | czytelna nazwa nadawcy, np. `Przewodnik Pielgrzyma` |
| `PB_ENCRYPTION_KEY` | oba | tak | szyfruje ustawienia PocketBase, w tym dane SMTP |

**Nie używamy darmowej skrzynki jako nadawcy.** SPF, DKIM i DMARC muszą być
spójne dla domeny, która wysyła kod OTP.

## 4. Rekordy DNS

Wartości poniżej są **przykładowe** — miejsca w nawiasach kwadratowych wypełnia
dostawca i administrator domeny. Rekordy wdrażamy po wyborze dostawcy, przed testem
dostarczalności.

| Typ | Nazwa | Wartość przykładowa | Uwagi |
| --- | --- | --- | --- |
| TXT | `<domena>` | `v=spf1 include:<dostawca> -all` | jeden rekord SPF; `-all` po potwierdzeniu, że wszystkie legalne wysyłki przechodzą |
| TXT | `<selektor>._domainkey.<domena>` | `v=DKIM1; k=rsa; p=<KLUCZ_PUBLICZNY_2048>` | klucz publiczny dostawcy; klucz prywatny zostaje u dostawcy; rotacja co 12 miesięcy (`R-14`) |
| TXT | `_dmarc.<domena>` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@<domena>; adkim=s; aspf=s; pct=100` | po 4 tygodniach obserwacji zmienić `p=quarantine` na `p=reject` |
| CNAME | `<selektor2>._domainkey.<domena>` | `<cel-dostawcy>` | tylko jeśli dostawca wymaga CNAME zamiast TXT |

**DMARC:** adres `dmarc@<domena>` musi istnieć i być odbierany — raporty agregowane
zawierają adresy IP i nagłówki wiadomości, więc skrzynka jest dostępna wyłącznie dla
administratora systemu. Token lub konto do odczytu raportów jest sekretem
([`sekrety.md`](sekrety.md) § 4.8).

## 5. Procedura weryfikacji DNS

```bash
# SPF
dig +short TXT <domena>

# DKIM
dig +short TXT <selektor>._domainkey.<domena>

# DMARC
dig +short TXT _dmarc.<domena>
```

```powershell
# Odpowiednik w PowerShell
Resolve-DnsName -Type TXT <domena>
Resolve-DnsName -Type TXT "<selektor>._domainkey.<domena>"
Resolve-DnsName -Type TXT "_dmarc.<domena>"
```

Kryteria zaliczenia:

1. SPF zawiera dokładnie jeden rekord `v=spf1` i kończy się `-all`.
2. DKIM zwraca klucz publiczny (`p=`) i nie zwraca błędu składni.
3. DMARC ma `p=quarantine` albo `p=reject`, `rua=mailto:...` i `adkim=s`, `aspf=s`.
4. Propagacja DNS została potwierdzona z co najmniej dwóch resolverów.
5. Test dostarczalności z [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md)
   przechodzi na czterech skrzynkach.

## 6. Szablon wiadomości OTP

Szablon jest ustawieniem PocketBase w migracji (nie w panelu `/_/`) i zawiera kod
w **treści**, bez linku, załączników i kodu w temacie. Nazwa pielgrzymki jest
podstawiana z kontekstu; brak nazwy nie może blokować wysyłki.

```text
Temat: Kod logowania do Przewodnika Pielgrzyma

Twój jednorazowy kod: {OTP}

Kod jest ważny 15 minut. Wpisz go w aplikacji.
Pielgrzymka: {PILGRIMAGE_NAME}

Jeżeli to nie Ty, zignoruj tę wiadomość. Nikt nie uzyska dostępu do konta
bez tego kodu.

Wiadomość wysłana automatycznie — nie odpowiadaj na nią.
```

Wymagania:

1. Kod wyłącznie w treści — **żadnego linku** (ADR-0003 pkt 8).
2. Zdanie „Jeżeli to nie Ty, zignoruj tę wiadomość" obecne w każdej wersji szablonu.
3. `From` z własnej domeny (`MAIL_FROM`), `Reply-To` na adres organizatora.
4. Brak załączników i słów typowych dla spamu w temacie.
5. Kod nie trafia do `email_messages`, logów ani odpowiedzi API
   ([`model-danych.md`](model-danych.md) § 3.13, `R-05`).
6. Zmiana treści szablonu wymaga ponownego testu dostarczalności — dostarczalność
   zmienia się razem z treścią.

## 7. Limit planu wysyłkowego

Szczyt ruchu przypada na dzień wyjazdu, gdy uczestnicy logują się po raz pierwszy
w terenie. Plan musi pokryć ten szczyt z zapasem; przekroczenie limitu oznacza brak
logowania dla części uczestników, czyli awarię operacyjną, a nie tylko koszt.

| Parametr | Wartość | Skąd |
| --- | --- | --- |
| Uczestnicy w szczycie (jeden dzień) | DO UZUPEŁNIENIA | dane organizatora |
| Żądania OTP w szczycie (1 h) | uczestnicy × 1,2 | założenie: 20% ponownych wysyłek |
| Limit planu — żądania/h | DO UZUPEŁNIENIA | panel dostawcy |
| Limit planu — wiadomości/dobę | DO UZUPEŁNIENIA | panel dostawcy |
| Zapas | co najmniej 30% | wymóg operacyjny |
| Decyzja | DO UZUPEŁNIENIA | czy plan pokrywa szczyt |

Jeśli plan nie pokrywa szczytu: wybierz wyższy plan albo ogranicz liczbę logowań
w dniu wyjazdu, prosząc uczestników o zalogowanie się przed wyjazdem. Nie „oszczędzaj"
na wysyłce kodu — to jedyna droga logowania.

## 8. Test dostarczalności

Protokół i tabela wyników: [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md).
Test wykonujemy **przed** uruchomieniem produkcji i po każdej zmianie dostawcy,
rekordów DNS albo treści szablonu.

## 9. Monitoring i reakcja

| Sygnał | Próg | Reakcja |
| --- | --- | --- |
| Nieudane wysyłki | > 5 w 15 min | sprawdź status dostawcy i `email_messages`; przełącz na fallback SMTP; powiadom koordynatora |
| Zużycie limitu planu | > 80% limitu dobowego | sprawdź szczyt logowań; podnieś plan lub ogranicz ponowne wysyłki |
| Wzrost trafień do spamu | którykolwiek test poza inboxem | wstrzymaj produkcję, sprawdź SPF/DKIM/DMARC i reputację domeny |
| Odpowiedzi `5xx` od dostawcy API | 3 kolejne | fallback SMTP; wpis `failed` w `email_messages`; alert |

Alerty trafiają do odbiorcy wskazanego w konfiguracji utrzymania
([`operacje.md`](operacje.md) § 5). Kanał bez odbiorcy jest bezużyteczny.

## 10. Lista kontrolna przed produkcją

- [ ] Dostawca wybrany, a decyzja wpisana do tabeli w § 1.
- [ ] Umowa powierzenia przetwarzania podpisana; numer, data i miejsce przechowywania
      oryginału wpisane do `rodo.md` § 9 (bez danych osobowych stron umowy).
- [ ] SPF, DKIM i DMARC wdrożone i zweryfikowane (§ 5); DMARC po 4 tygodniach
      przechodzi na `p=reject`.
- [ ] Test czterech skrzynek zaliczony ([`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md)).
- [ ] Szablon OTP zawiera kod w treści, zdanie „jeżeli to nie Ty, zignoruj"
      i nie zawiera linku.
- [ ] Limit planu pokrywa szczyt w dniu wyjazdu (§ 7).
- [ ] `PB_ENCRYPTION_KEY`, `SMTP_PASSWORD`/`MAIL_API_KEY` i token DMARC mają wiersze
      w [`sekrety.md`](sekrety.md).
- [ ] Monitoring nieudanych wysyłek i limitu planu działa.

**BLOKADA PRODUKCJI:** brak któregokolwiek punktu z listy oznacza, że wdrożenie
produkcyjne nie może się rozpocząć.

## 11. Powiązane dokumenty

- [`rodo.md`](rodo.md) § 2, § 9 — rejestr czynności i transfer poza EOG
- [`poczta-dostarczalnosc.md`](poczta-dostarczalnosc.md) — protokół testu czterech skrzynek
- [`sekrety.md`](sekrety.md) — inwentarz i rotacja sekretów poczty
- [`operacje.md`](operacje.md) § 5, § 7 — alerty i typowe problemy
- [ADR-0003](../adr/0003-auth-email-otp.md) — OTP, kod w treści, brak linku
- [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md) pkt 10 — zakaz transferu poza EOG
