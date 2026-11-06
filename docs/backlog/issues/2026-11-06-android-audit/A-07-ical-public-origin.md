# A-07 — Publiczny origin feedu iCal

- **Typ:** bug
- **Priorytet:** P0
- **Warstwa:** android, web, api
- **Zależy od:** A-03
- **Blokuje:** kalendarz/feed w APK
- **Rozmiar:** S
- **Wymaga ADR:** nie
- **Etykiety:** `android`, `web`, `bug`, `P0`

## Problem

Feed iCal jest budowany po stronie API z `APP_ADDRESS`/`settings.meta.appURL`.
W dev jest to `http://localhost`. Klient podmienia origin tylko wtedy, gdy
`pageOrigin === apiOrigin`. W Cordowie:

- `pageOrigin` = `http://localhost` (bez portu),
- `apiOrigin` = `VITE_PB_URL` = `http://10.0.2.2:8080` (emulator) lub LAN IP,

więc warunek nigdy nie jest spełniony i feed zostaje przy `http://localhost`.
Telefon/Google Calendar nie osiągnie tego adresu.

Dotyczy to także `.ics` i „Dodaj przez URL”, nie tylko subskrypcji.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/features/plan/utils/calendarSubscription.ts:40-47` | `resolveFeedOrigin` tylko przy równych originach |
| `apps/web/src/features/plan/composables/useCalendarFeed.ts:43-52` | użycie resolvera |
| `apps/api/hooks/icalFeed.pb.js:143-168` | budowa URL z `APP_ADDRESS`/`appURL` |
| `.env` | `APP_ADDRESS=http://localhost` |
| `infra/docker/docker-compose.override.yml` | `APP_ADDRESS=:80` tylko dla Caddy, API nadal `localhost` |

**Pewność:** potwierdzone (logika i konfiguracja). Adres feedu wymaga testu z
drugiego urządzenia.

## Zakres

- [ ] Wprowadzić jawny publiczny origin feedu dla builda mobilnego, np.
      `VITE_PUBLIC_FEED_ORIGIN`/`VITE_PUBLIC_APP_URL`, i używać go, gdy strona
      działa na `localhost` lub innym originie niż API.
- [ ] Alternatywa: API buduje feed z `X-Forwarded-Host`/publicznego hosta, a
      klient nie podmienia originu.
- [ ] Dla dev/emulatora dopuścić `http://10.0.2.2:8080` tylko w buildzie dev;
      release wymaga HTTPS.
- [ ] Nie zostawiać `localhost` w feedzie, jeśli urządzenie nie jest hostem.
- [ ] Zaktualizować testy `calendarSubscription` (obecny test utrwala
      „zostaw adres API przy różnych originach” — ma być świadoma decyzja).

## Poza zakresem

- Zmiana formatu ICS.
- Subskrypcja w kalendarzu systemowym (A-02).
- Publiczny hosting feedu.

## Kryteria akceptacji

- [ ] W APK adres feedu (`data-testid="calendar-feed-url"`) jest osiągalny z
      innego urządzenia w tej samej sieci (albo publiczny HTTPS).
- [ ] „Dodaj przez URL” w Google Calendar przyjmuje adres i pobiera wydarzenia.
- [ ] `.ics` pobrany z APK zawiera poprawny URL/UID; nie ma `localhost`.
- [ ] Web na `localhost:8080` działa bez zmian.
- [ ] Test jednostkowy: page=localhost, api=10.0.2.2 → feed używa publicznego
      originu; page=api → zachowanie bez zmian.
- [ ] Bramka jakości zielona.

## Plan testów

1. Emulator: Plan → karta kalendarza → odczytaj URL.
2. Otwórz URL w przeglądarce na hoście i na emulatorze.
3. Dodaj feed w Google Calendar z telefonu.
4. Sprawdź `.ics` w edytorze (brak localhost).
5. Test regresji web.

## Ryzyka / uwagi

- Feed może zawierać token/identyfikator pielgrzymki; nie logować go.
- Publiczny origin musi być spójny z CORS i certyfikatem.
- Nie hardcodować IP emulatora w release.
