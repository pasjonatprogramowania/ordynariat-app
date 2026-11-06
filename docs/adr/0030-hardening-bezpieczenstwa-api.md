# ADR-0030: Hardening bezpieczeństwa API po audycie

- **Status:** Zatwierdzony
- **Data:** 2026-11-05
- **Decydenci:** właściciel produktu (polecenie wdrożenia audytu 2026-11-05), agent implementujący
- **Dotyczy:** `users`, `participants`, `push_subscriptions`, endpointy `/api/ordynariat/*`, Caddy, Docker Compose, push-worker

## Kontekst

Audyt statyczny wykazał ścieżki eskalacji uprawnień i obejścia reguł biznesowych:

- administrator pielgrzymki mógł zmienić e-mail konta bez przypisania (w tym
  superadministratora), a następnie zalogować się kodem OTP na ten adres;
- kod potwierdzenia usunięcia konta był wyliczalny z tokenu i `expiresAt`;
- uczestnik mógł przy tworzeniu zapisu ustawić `status` i `group`;
- `delete-participant` nie sprawdzał pielgrzymki i mógł usunąć konto administratora;
- retencję mógł uruchomić każdy administrator, a cron wykonywał usuwanie bez
  jawnego włączenia;
- PocketBase za Caddy widział jeden adres IP, więc limity OTP i zapisów działały
  na wspólnym liczniku;
- kontener API nie otrzymywał soli, wersji zgody i nadawcy poczty, a klucz
  szyfrowania ustawień był opcjonalny;
- subskrypcja push mogła wskazywać obcą pielgrzymkę, a worker push nie odnawiał
  tokenu superusera.

## Decyzja

1. **Konta:** administrator pielgrzymki może zmieniać wyłącznie konta zwykłych
   użytkowników przypisanych do jego pielgrzymki albo konta bez przypisania
   (tylko w celu przypisania do siebie). Nie zmienia `email`, `verified`, roli,
   flag superadministratora ani kont innych administratorów. Reguła `updateRule`
   i `deleteRule` wyklucza konta `is_superadmin = true` oraz konta z rolą `admin`.
2. **RODO:** kod usunięcia konta jest losowy (6 cyfr z `$security`), a w pamięci
   procesu trzymany jest tylko dla testowego endpointu. Endpoint testowy działa
   wyłącznie w środowiskach z allowlisty `development/local/test`.
3. **Zapis uczestnika:** dla nie-administratora serwer wymusza `status = pending`
   (potem ewentualnie `waitlist`) i `group = ""`. Duplikat dla zapisu bez konta
   jest wykrywany po znormalizowanym e-mailu w ramach pielgrzymki.
4. **Twarde usunięcie:** `delete-participant` wymaga zgodności pielgrzymki
   uczestnika z `assigned_pilgrimage` administratora (superadministrator omija)
   i odmawia usunięcia konta z rolą `admin` lub flagą `is_superadmin`.
5. **Retencja:** endpoint `retention/run` jest dostępny tylko dla superusera
   PocketBase lub konta z `is_superadmin = true`. Cron tworzy raport zawsze, ale
   usuwa dane tylko przy `RETENTION_EXECUTE=true`; karencja 30 dni pozostaje
   mechanizmem zatwierdzenia.
6. **Adres klienta:** Caddy nadpisuje `X-Forwarded-For` i `X-Real-IP` adresem
   połączenia, a PocketBase ma włączone `trustedProxy.headers = ["X-Forwarded-For"]`
   z `useLeftmostIP = false`. Dzięki temu limity per IP działają na adresie
   pielgrzyma, a nie Caddy.
7. **Sekrety i poczta:** produkcyjny start wymaga `PB_ENCRYPTION_KEY`,
   `CONSENT_IP_PEPPER`, `OTP_IP_SALT`, `MAIL_FROM` (nie `example.com`) i
   `MAIL_FROM_NAME`. Wartości deweloperskie są odrzucane przy `APP_ENV=production`.
8. **Push:** subskrypcja może wskazywać wyłącznie pielgrzymkę użytkownika
   (albo dowolną dla superadministratora/demo). Powiadomienie powstaje tylko dla
   wydarzenia w opublikowanym dniu. Worker loguje się wyłącznie jako superuser,
   odnawia token i przy błędzie ponawia próbę zamiast kończyć proces.
9. **iCal:** link do subskrypcji dostaje wyłącznie właściciel pielgrzymki,
   superadministrator lub konto demo. Adres bazowy pochodzi z `appURL` ustawień,
   nie z nagłówka `Host`.
10. **Demo:** endpoint demo wymaga jednocześnie allowlisty `APP_ENV` i jawnego
    `DEMO_LOGIN_ENABLED=true`; w produkcji konta demo są degradowane przy starcie.
11. **Dostęp do panelu PB:** Caddy blokuje `/api/collections/_superusers*`,
    `/api/settings*`, `/api/backups*` i `/api/collections/_otps*`.

## Rozważone alternatywy

- **Tylko UI bez zmian w API.** Odrzucone: reguły i hooki są jedyną granicą
  zaufania; UI można pominąć bezpośrednim żądaniem.
- **Usunięcie kont demo zamiast dodatkowej bramki.** Odrzucone: demo jest
  potrzebne w rozwoju; jawna flaga środowiskowa wystarcza i nie blokuje pracy.
- **Zaufanie `X-Forwarded-For` bez nadpisywania w Caddy.** Odrzucone: klient
  mógłby podszyć się pod inny adres i obejść limiter.
- **Losowy token zamiast kodu 6-cyfrowego.** Odrzucone: użytkownicy przepisują
  kod z e-maila; losowość kodu usuwa wyliczalność bez zmiany UX.
- **Brak automatycznej retencji.** Odrzucone: RODO wymaga terminowego usuwania;
  jawny przełącznik `RETENTION_EXECUTE` i karencja dają kontrolę człowiekowi.

## Konsekwencje

### Pozytywne

- Zamknięte ścieżki przejęcia konta, masowego przypisania pól i IDOR.
- Limity OTP i zapisów działają per pielgrzym, a nie per Caddy.
- Produkcja nie wystartuje z domyślnym pepperem ani pustym kluczem szyfrowania.
- Worker push wznawia pracę po wygaśnięciu tokenu.

### Negatywne / koszty

- Administrator nie może już edytować kont innych administratorów; wymaga to
  superadministratora.
- Wymagane nowe zmienne środowiskowe wydłużają konfigurację wdrożenia.
- Testy integracyjne muszą używać `Host` innego niż `appURL`, aby dowieść braku
  zależności od nagłówka.

## Poza zakresem tego ADR

Świadomie odroczone, wymagają osobnej decyzji i zadania:

- szyfrowanie `participants.pesel` i `participants.health_notes` na poziomie pola,
- w pełni transakcyjny limit pojemności pielgrzymki (wyścig równoległych zapisów),
- trwały, wspólny między procesami limiter anonimowych zapisów (dziś pamięć procesu),
- skrócenie 30-dniowej sesji lub rotacja tokenu przy podejrzeniu kradzieży,
- hasło superusera widoczne w argumentach `pocketbase superuser upsert` w `ps`,
- token iCal w ścieżce URL (Caddy usuwa query z logów, ale ścieżka zostaje).

## Powiązane

- [`0026-przydzial-kont-do-pielgrzymki.md`](0026-przydzial-kont-do-pielgrzymki.md)
- [`0010-lokalizacja-bezpieczenstwo-danych.md`](0010-lokalizacja-bezpieczenstwo-danych.md)
- [`../architecture/reguly-dostepu.md`](../architecture/reguly-dostepu.md)
