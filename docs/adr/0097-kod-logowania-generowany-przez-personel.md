# ADR-0097: Kod logowania generowany przez personel

- **Status:** Zatwierdzony
- **Data:** 2026-12-15
- **Decydenci:** właściciel produktu (decyzja z 2026-12-15)
- **Dotyczy:** `apps/api/hooks`, `apps/api/migrations/1751010300_staff_login_code.js`, `apps/admin`, `packages/api-client`, ADR-0003, ADR-0056, AGENTS.md § 5

## Kontekst

Organizator lub opiekun grupy może pomagać osobie, która nie może odebrać kodu logowania z e-maila. Dotychczasowy publiczny przepływ celowo nie ujawnia kodu w odpowiedzi API, wysyła go wyłącznie e-mailem i podlega limitom oraz cooldownowi. AGENTS.md § 5 zakazuje kodów OTP w logach i API, a ADR-0003 wymaga korzystania z wbudowanego mechanizmu OTP PocketBase.

Potrzebna jest ograniczona ścieżka dla personelu, która nie tworzy własnego mechanizmu uwierzytelniania, nie wysyła e-maila i nie osłabia publicznych endpointów OTP.

## Decyzja

Przyjmujemy świadomy, zatwierdzony przez właściciela wyjątek od zakazu zwracania kodu OTP w API wyłącznie dla chronionego endpointu `POST /api/ordynariat/staff/login-code` z treścią `{ userId }`.

1. Odpowiedź `{ otpId, code, expiresAt }` zawiera kod tylko dla zalogowanego personelu uprawnionego do wskazanego konta. Administrator bez uprawnień superadmina może wybrać wyłącznie konto `user` lub `opiekun` ze swojej `assigned_pilgrimage`. Opiekun może wybrać wyłącznie konto `user` ze swojej grupy i pielgrzymki, które nie jest superadminem. Kod dla konta `admin` lub superadmina może wygenerować tylko superadmin albo superuser PocketBase. Pielgrzym otrzymuje 403, a żądanie bez uwierzytelnienia 401.
2. Hook tworzy rekord w systemowej kolekcji `_otps` dokładnie z długością kodu i czasem ważności skonfigurowanymi dla kolekcji `users` w PocketBase 0.40.5. Kod przechodzi standardową weryfikację `auth-with-otp`. Nie powstaje własny mechanizm hashowania, porównywania ani unieważniania kodów.
3. Ścieżka nie wywołuje publicznego `request-otp`, nie wysyła e-maila, nie tworzy publicznego licznika wiadomości i nie stosuje cooldownu ani limitów per e-mail/IP. Nie zmienia limitów publicznych endpointów z ADR-0056.
4. Przed utworzeniem OTP hook zapisuje w `access_logs` aktora, identyfikator konta docelowego i automatyczny czas rekordu. Błąd zapisu audytu przerywa operację odpowiedzią 500 bez utworzenia i zwrócenia kodu. Dla superusera PocketBase pole `user` pozostaje puste, a jego identyfikator trafia do `details`. Kod i jego identyfikator nie trafiają do wpisu audytu ani do logów serwera, przeglądarki lub telemetrii.
5. Panel udostępnia widok „Kod logowania” adminowi i opiekunowi przez istniejące bramki ról. Kod jest wyświetlany tylko po udanym żądaniu, z czasem wygaśnięcia i przyciskiem kopiowania.
6. Słownik `access_logs.action` zostaje rozszerzony migracją o akcję `staff_login_code`. Nie zmieniamy reguł dostępu kolekcji ani schematu kont.

## Konsekwencje

### Pozytywne

- Personel może odblokować logowanie osoby bez dostępu do skrzynki, bez znajomości hasła i bez modyfikowania publicznego przepływu OTP.
- Standardowa jednorazowość, ważność i weryfikacja kodu pozostają w PocketBase.
- Zakres opiekuna jest egzekwowany na serwerze, a każda operacja ma ślad audytowy bez sekretu.

### Negatywne / koszty

- Przejęcie sesji personelu umożliwia wygenerowanie kodu do zwykłych kont w zakresie tej sesji. Konta administratorów i superadministratorów są dostępne wyłącznie dla superadmina, a zakres zwykłego admina i opiekuna oraz wymagany audyt ograniczają nadużycia.
- Kod pojawia się w jednej odpowiedzi API i na ekranie personelu. Nie wolno umieszczać go w URL, logach, historii edycji ani wpisie audytu.
- Brak limitu wywołań zwiększa możliwość nadużycia przez uprawnione konto; kompensacją jest ograniczenie ról i zakresu oraz audyt każdej operacji.

### Neutralne

- Publiczne żądanie kodu nadal działa bez zmian, z wysyłką e-maila i dotychczasowymi limitami.
- Wygenerowanie kolejnego kodu nie unieważnia wcześniejszych kodów, zgodnie z zachowaniem standardowego mechanizmu PocketBase.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Ręczne logowanie osoby przez konto organizatora | Miesza tożsamości i przypisuje działania pielgrzyma niewłaściwemu kontu. |
| Wysyłka kodu na inny adres przez personel | Zmienia tożsamość logowania i wymaga dodatkowego przepływu weryfikacji adresu. |
| Własna kolekcja kodów i własna weryfikacja | Powiela zabezpieczenia PocketBase i zwiększa ryzyko błędów jednorazowości oraz wygasania. |
| Wyłączenie limitów publicznego `request-otp` | Osłabia ochronę wszystkich użytkowników i nadal nie rozwiązuje braku dostępu do e-maila. |
| Generowanie kodu wyłącznie przez superadministratora | Nie realizuje zatwierdzonej pomocy przez admina i opiekuna w terenie. |

## Powiązane

- ADR-0003 — wbudowany mechanizm OTP PocketBase.
- ADR-0056 — limity publicznych endpointów OTP.
- ADR-0042 — rola i zakres opiekuna grupy.
- Zgłoszenie właściciela z 2026-12-15, bez GitHub Issue.
