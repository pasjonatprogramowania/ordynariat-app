# A-15 — Wiele urządzeń i współbieżna edycja w panelu organizatora

- **Typ:** bug / architektura
- **Priorytet:** P0
- **Warstwa:** admin, backend, api-client, web
- **Zależy od:** A-04 (kolejka offline), A-05 (izolacja sesji)
- **Blokuje:** bezpieczną pracę organizatora na telefonie i laptopie
- **Rozmiar:** L
- **Wymaga ADR:** tak — [ADR-0034](../../../adr/0034-wielourzadzeniowa-edycja-admina.md)
- **Etykiety:** `admin`, `backend`, `security`, `P0`

## Problem

Organizator może być zalogowany tym samym kontem na kilku urządzeniach:
telefonie z APK, laptopie w przeglądarce, drugiej karcie tej samej przeglądarki.
Samo logowanie **nie psuje danych** — PocketBase wydaje niezależne tokeny JWT, a
wylogowanie czyści tylko lokalny `localStorage`. Problemem jest brak mechanizmu
wykrywania konfliktów i brak odświeżania:

- panel ładuje listy przy montowaniu widoku i po własnych zapisach, nie na
  fokus/`resume` innego urządzenia;
- większość repozytoriów wysyła PATCH bez `expectedUpdatedAt`;
- tylko `ParticipantRepository.updateAdmin()` ma porównanie `updated`, ale
  robi je jako GET → compare → PATCH, więc nie jest atomowe i dotyczy jednego
  ekranu;
- `adminContext` (aktywna pielgrzymka) jest per urządzenie, co jest poprawne,
  ale każdy zapis musi jawnie nieść ID pielgrzymki;
- brak realtime (WebSocket/SSE/CRDT).

Skutek: dwa urządzenia mogą nadpisać się nawzajem bez ostrzeżenia, a użytkownik
może widzieć dane, których już nie ma.

## Scenariusze do pokrycia

| # | Scenariusz | Oczekiwane zachowanie |
| --- | --- | --- |
| 1 | A i B edytują tego samego uczestnika | drugi zapis dostaje 409 i komunikat „Rekord zmienił się na innym urządzeniu” |
| 2 | A zmienia grupę, B ma starą listę grup | B nie zapisuje nieaktualnego przypisania; dostaje 409/odświeżenie |
| 3 | A archiwizuje pielgrzymkę, B ma ją aktywną | B dostaje 404/409 i aktualizuje kontekst; nie edytuje archiwalnej |
| 4 | A publikuje plan, B edytuje dni | B nie cofa publikacji; konflikt lub odświeżenie |
| 5 | A usuwa dokument, B ma otwarty formularz | B dostaje 404 i nie tworzy sieroty |
| 6 | A zmienia rolę użytkownika, B ma otwarty panel | serwer blokuje operacje; B odświeża profil i pokazuje brak dostępu |
| 7 | Token A wygasa, B pracuje | tylko A się wylogowuje; B działa dalej |
| 8 | A wylogowuje się, B jest zalogowany | B pozostaje zalogowany (sesje niezależne) |
| 9 | A ma pielgrzymkę X, B pielgrzymkę Y | każdy zapis niesie własne ID; brak mieszania danych |
| 10 | B ma w kolejce offline zapis, A zmienił rekord | po flushu B dostaje 409 i nie nadpisuje |

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `packages/api-client/src/session.ts:11-12,99-203` | token/user w `localStorage`, brak listy sesji |
| `packages/api-client/src/client.ts:167-175` | `authRefresh` (odświeżenie tokenu), bez unieważniania innych |
| `packages/api-client/src/repositories.ts:751-771` | `updateAdmin` z `expectedUpdatedAt` (GET → compare → PATCH, tylko uczestnicy) |
| `packages/api-client/src/repositories.ts:296,340,506,642,668` | pozostałe `update()` bez warunku wersji |
| `apps/admin/src/stores/adminContext.ts` | `activeId` w `localStorage`, per urządzenie |
| `apps/admin/src/views/PilgrimagesView.vue:64-69` | reload tylko na mount/po własnym zapisie |
| brak WebSocket/SSE w repo | brak realtime |

**Pewność:** potwierdzone (kod). Zachowanie UI przy 409 i konkretne scenariusze
wymagają testu z dwoma kontekstami.

## Zakres

- [ ] Wybrać mechanizm wersjonowania: `expectedUpdatedAt` (nagłówek/pole) albo
      `version` (integer) — decyzja w ADR-0034, implementacja w A-15.
- [ ] Dodać atomowe sprawdzenie po stronie PocketBase (hook
      `OnRecordUpdateRequest`) zwracające **409** bez zapisu, gdy wersja się
      nie zgadza. Nie polegać wyłącznie na GET → compare → PATCH.
- [ ] Objąć wszystkie mutacje administracyjne: pielgrzymki, grupy, uczestnicy,
      treści (pieśni, modlitwy, plan, aktualności, dokumenty), osoby,
      ustawienia, punkty mapy.
- [ ] W `packages/api-client` ujednolicić API: `update(id, patch, { expected })`
      i mapowanie 409 na czytelny `AppError` z `retryable: false`.
- [ ] W UI: przy 409 nie zamykać formularza; pokazać „Rekord zmienił się na
      innym urządzeniu” + „Odśwież dane”; nie robić cichego retry.
- [ ] Odświeżanie na `focus`/`visibilitychange` (web) i `resume` (Cordova)
      z throttlingiem (np. min. 5 s); unieważniać cache po mutacji.
- [ ] Każdy zapis admina ma jawne ID pielgrzymki w ścieżce/body/filtrze;
      `activeId` zostaje tylko dla UI.
- [ ] Po 401/403 odświeżyć profil (`refreshUser`) i pokazać brak dostępu;
      nie zakładać, że rola z tokenu nadal obowiązuje.
- [ ] Nie dodawać realtime w tym issue; jeśli produkt go wymaga, osobny ADR.

## Poza zakresem

- WebSocket/SSE/CRDT.
- Zdalne wylogowanie wszystkich urządzeń.
- Zmiana modelu OTP/JWT.
- Blokady rekordów (locks).

## Kryteria akceptacji

- [ ] Dwa konteksty przeglądarki (lub telefon + laptop) edytują ten sam rekord:
      drugi zapis dostaje 409 i nie nadpisuje danych.
- [ ] Konflikt jest widoczny w UI; użytkownik może odświeżyć i ponowić.
- [ ] Wszystkie mutacje administracyjne mają wersjonowanie (lista w zakresie).
- [ ] Po powrocie do karty/aplikacji lista i otwarty rekord odświeżają się
      (z throttlingiem), a cache jest unieważniany po zapisie.
- [ ] Zmiana roli na `user` blokuje operacje admina po stronie serwera; klient
      po 401/403 odświeża profil i pokazuje komunikat.
- [ ] Wylogowanie na A nie wylogowuje B; wygaśnięcie tokenu A nie dotyczy B.
- [ ] Zapis offline z B po zmianie na A kończy się 409, nie nadpisaniem.
- [ ] Test integracyjny: dwa klienty, ten sam rekord, oczekiwany 409.
- [ ] Test UI: konflikt nie zamyka formularza.
- [ ] Bramka jakości zielona.

## Plan testów

1. Dwa konteksty Playwright (A i B), ten sam admin, edycja uczestnika:
   A zapisuje, B zapisuje na starym `updated` → 409.
2. Telefon + laptop: zmiana grupy, konflikt, odświeżenie.
3. A archiwizuje pielgrzymkę, B próbuje edytować → 404/409.
4. A zmienia rolę, B wykonuje akcję admina → 403/401 + komunikat.
5. A wylogowuje się, B nadal działa; A token expires, B działa.
6. B offline zapisuje, A zmienia rekord, B wraca → 409.
7. Sprawdź, że kontekst X/Y nie miesza danych (ID w żądaniu).

## Ryzyka / uwagi

- Obecne `expectedUpdatedAt` dla uczestników jest nieatomowe; nie rozszerzać
  tego wzorca na inne repo bez hooka.
- 409 musi być rozróżnialne od 400/403 w UI; nie pokazywać „błąd serwera”.
- Nie używać `updated` jako wersji, jeśli PocketBase zmienia je przy każdym
  zapisie także pól technicznych; sprawdzić w testach.
- Konflikt a offline: kolejka musi zachować wpis po 409 i pokazać go
  użytkownikowi, nie kasować.
- Nie obiecywać realtime; użytkownik musi wiedzieć, że dane mogą być chwilowo
  nieaktualne.

## Stan implementacji (2026-11-06, branch `fix/a15-concurrency`)

Zrobione:

- `packages/api-client` wysyła `X-Expected-Updated-At` w `PATCH`; repozytoria
  uczestników, pielgrzymek, grup, użytkowników, pieśni, modlitw, planu,
  wydarzeń, punktów mapy, aktualności, osób i dokumentów przyjmują
  `{ expectedUpdatedAt }` jako trzeci argument.
- `apps/api/hooks/optimisticConcurrency.pb.js` porównuje wersję przed zapisem
  i zwraca 409 bez zmiany rekordu; żądania bez nagłówka działają jak dotąd.
- `updateAdmin` nie wykonuje już GET → compare → PATCH.
- Po udanym zapisie cache kolekcji w danej aplikacji jest unieważniany.
- Formularz uczestnika przy 409 zostaje otwarty, pokazuje komunikat
  „Rekord zmienił się na innym urządzeniu” i przycisk „Odśwież dane”.
- Listy i otwarte rekordy odświeżają się na `focus`/`visibilitychange`/`resume`
  z throttlingiem 5 s (wspólny `useRefreshOnResume`).
- Testy: integracyjny (dwa klienty, ten sam rekord, 409, brak nadpisania,
  równoległe zapisy) oraz test komponentu (409 nie zamyka formularza).

Otwarte / poza tą zmianą:

- Pełny test Playwright na dwóch kontekstach przeglądarki (wymaga E2E).
- Jawne ID pielgrzymki w każdym żądaniu administracyjnym (osobny zakres
  bezpieczeństwa; obecnie rekordy treści niosą je w payloadzie przy tworzeniu).
- Odświeżanie profilu po 401/403 (A-05).
- Kolejka offline (A-04) musi zachować wpis po 409 — po stronie klienta
  `retryable: false`, więc wpis nie jest ponawiany automatycznie.
