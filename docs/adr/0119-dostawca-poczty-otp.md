# ADR-0119: Dostawca poczty dla kodów OTP — SadaSend do testów, Brevo na produkcji

- **Status:** Proponowany
- **Data:** 2026-12-22
- **Decydenci:** właściciel repozytorium (wybór dostawców, przekazany agentowi 2026-12-22), szczegóły: agent, do akceptacji w PR
- **Dotyczy:** [#660](https://github.com/pasjonatprogramowania/ordynariat-app/issues/660), `apps/api/hooks/onRecordRequestOTPRequest.pb.js`, `.env.example`, [`poczta.md`](../architecture/poczta.md), [ADR-0003](0003-auth-email-otp.md), [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md)

## Kontekst

Kod OTP z e-maila to podstawowy sposób logowania, a dostawca poczty nie był wybrany.
Issue #660 opisuje EmailLabs i Brevo. Właściciel wybrał 2026-12-22 SadaSend do testów i Brevo docelowo.

Domyślna konfiguracja nie mogła działać z żadnym z nich. W PocketBase 0.40.5
`smtp.tls = true` oznacza szyfrowanie od pierwszego bajtu (port 465), a przykład
łączył je z portem 587, który zaczyna jawnie i przechodzi na TLS przez STARTTLS.
Hak zapisywał też nowe hasło SMTP tylko razem ze zmianą innego pola, więc sama
wymiana klucza nie miała skutku.

## Decyzja

Przyjmujemy **SadaSend na środowiskach testowych i Brevo na produkcji**, oba przez
SMTP (`SMTP_MODE=smtp`).

| Środowisko | `SMTP_HOST` | `SMTP_PORT` | `SMTP_TLS` |
| --- | --- | --- | --- |
| testy, staging | `smtp.sadasend.com` | `587` | `false` (STARTTLS) |
| produkcja | `smtp-relay.brevo.com` | `587` | `false` (STARTTLS) |

1. `SMTP_TLS=true` oznacza TLS od początku połączenia (zwykle port 465), `false`
   oznacza STARTTLS, gdy serwer go oferuje. Pusta wartość wybiera tryb po porcie:
   465 → `true`, inny → `false`.
2. Zmiana dowolnej zmiennej SMTP, także samego hasła, jest zapisywana do ustawień
   PocketBase przy pierwszym żądaniu kodu po restarcie API. Wyjątek: puste
   `SMTP_PASSWORD` przy tym samym serwerze i koncie nie kasuje zapisanego hasła.
3. Klucze są tylko w `.env` na serwerze. Każde środowisko ma własny klucz.
4. SadaSend wysyła wyłącznie na skrzynki testowe zespołu, bez danych pielgrzymów. Aplikacja wysyła kod na każdy
   wpisany adres, więc pilnuje tego lista dozwolonych odbiorców ustawiona na kluczu w panelu SadaSend.
   Firma ma siedzibę w Pakistanie, a główne serwery w Niemczech; treść wiadomości trzyma 30 dni w planie bezpłatnym
   ([polityka prywatności](https://sadasend.com/privacy), stan na 2026-12-22). Dane inne niż testowe wymagałyby
   umowy powierzenia z klauzulami SCC (ADR-0010 pkt 10).
5. Produkcja nie startuje przed podpisaniem umowy powierzenia z Brevo i testem z
   [`poczta-dostarczalnosc.md`](../architecture/poczta-dostarczalnosc.md).

## Konsekwencje

### Pozytywne

- Zmiana dostawcy to zmiana `.env`, bez zmiany kodu.
- Awaria lub limit testów nie blokuje logowania na produkcji.

### Negatywne / koszty

- Bezpłatny plan Brevo ma według #660 limit 300 wiadomości na dobę. Przed dużym zapisem trzeba sprawdzić plan
  (`poczta.md` § 7). Limity aplikacji są na adres i IP, więc nie chronią dobowej puli. Po jej wyczerpaniu zostaje
  kod wygenerowany przez opiekuna lub admina ([ADR-0097](0097-kod-logowania-generowany-przez-personel.md)).
- SMTP nie zwraca zdarzeń dostarczenia; odrzucenia widać tylko w panelu dostawcy.
- Własna domena potrzebuje osobnych rekordów SPF i DKIM dla obu dostawców.

### Neutralne

- Przy `SMTP_TLS=false` klient nie wyśle loginu i hasła, jeśli serwer zdalny nie przejdzie na TLS.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| EmailLabs | Właściciel wybrał Brevo. |
| Jeden dostawca wszędzie | Testy zużywałyby limit i reputację produkcyjnej domeny. |
| API dostawcy zamiast SMTP | Wymaga własnego haka i testów; SMTP PocketBase wystarcza. |

## Powiązane

- Issues: #660
- Dokumentacja: [`poczta.md`](../architecture/poczta.md), [`auth-kontrakt.md`](../architecture/auth-kontrakt.md)
