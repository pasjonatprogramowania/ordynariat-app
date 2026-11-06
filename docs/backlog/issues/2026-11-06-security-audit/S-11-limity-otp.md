# S-11 — Limity OTP: wyścig, lockout ofiary, martwy monitoring

- **Severity:** MEDIUM
- **Priorytet:** P2
- **Warstwa:** api
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `P2`

## Problem

1. **TOCTOU:** hook sprawdza `email_messages` (cooldown/5h) **przed** zapisem
   licznika. Równoległe żądania widzą „brak wysyłki” i wszystkie przechodzą;
   limit per e-mail przestaje działać, zostaje tylko 20/h/IP.
2. **Lockout ofiary:** PocketBase liczy nieudane próby per rekord użytkownika
   (5/180 s). Atakujący zna e-mail, pobiera `otpId` i wysyła 5 błędnych kodów —
   blokuje poprawne kody ofiary.
3. **Monitoring:** próg `otp_abuse` to 15 żądań/h, ale domyślny limit
   `OTP_MAX_PER_HOUR=5` odrzuca 6. żądanie wcześniej. `SECURITY_ALERT_TO` nie
   jest nigdzie czytany.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/hooks/onRecordRequestOTPRequest.pb.js:203-250` | sprawdzenie przed zapisem |
| `:252-304` | próg `requestCount >= 15` |
| `.env.example:86,110` | limit 5/h, `SECURITY_ALERT_TO` |
| PocketBase 0.40.5 `record_auth_with_otp.go` | limit per rekord 5/180 s |

**Pewność:** potwierdzone kodem/źródłem PB; wyścig wymaga testu współbieżnego.

## Zakres

- [ ] Atomowy limit per e-mail (transakcja, unikalny indeks okna, blokada).
- [ ] Próg monitoringu liczony od `OTP_MAX_PER_HOUR` (np. 80%) i wysyłka na
      `SECURITY_ALERT_TO`; dodać licznik per IP.
- [ ] Ograniczyć wpływ błędnych prób na konto ofiary (monitoring/alarm,
      ewentualnie inne API); udokumentować ryzyko.
- [ ] Test współbieżny: 10 równoległych request-otp → tylko 1 przechodzi.
- [ ] Test: 5 żądań generuje `security_events`/alert.

## Kryteria akceptacji

- [ ] Cooldown 60 s i 5/h działają także przy równoległych żądaniach.
- [ ] Alert o nadużyciu jest wysyłany.
- [ ] Lockout ofiary jest wykrywany/monitorowany.
- [ ] Testy w CI.

## Ryzyka

- Atomowy limit w SQLite może zwiększyć contention; testować.
- Nie ujawniać w odpowiedzi, czy konto istnieje.
