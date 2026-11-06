# A-05 — Izolacja sesji aplikacji pielgrzyma i panelu admina

- **Typ:** bug / bezpieczeństwo
- **Priorytet:** P0
- **Warstwa:** android, web, api-client
- **Zależy od:** -
- **Blokuje:** A-15
- **Rozmiar:** M
- **Wymaga ADR:** tak — [ADR-0034](../../../adr/0034-wielourzadzeniowa-edycja-admina.md)
- **Etykiety:** `android`, `web`, `security`, `P0`

## Problem

W APK aplikacja pielgrzyma i panel organizatora są serwowane z tego samego
originu `http://localhost` (różne ścieżki, ten sam origin). Obie aplikacje
używają tego samego `SessionStore` i tych samych kluczy:

- `ordynariat:token`
- `ordynariat:user`

Skutki:

1. Zalogowanie organizatora w panelu nadpisuje token pielgrzyma.
2. Wylogowanie w panelu (`session.clear()`) usuwa token pielgrzyma.
3. `clearCache()` w `adminSession.logout()` kasuje `ordynariat:cache:*`, czyli
   cache offline pielgrzyma (plan, treści, migawki).
4. 401 w panelu wywołuje `onUnauthorized` → logout → czyści sesję i cache
   obu kontekstów.
5. Konto demo admina w aplikacji pielgrzyma natychmiast robi
   `window.location.replace('/admin/index.html')`; to zamierzone, ale przy
   współdzielonym storage utrudnia zrozumienie, który kontekst jest aktywny.

To nie jest problem „wielu urządzeń” (ADR-0034), tylko **wielu aplikacji na
jednym urządzeniu**.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `packages/api-client/src/session.ts:11-12` | stałe kluczy `ordynariat:token`/`ordynariat:user` |
| `apps/admin/src/stores/adminSession.ts:41` | admin używa tego samego `SessionStore` |
| `apps/admin/src/stores/adminSession.ts:155-164` | `logout()` → `session.clear()` + `clearCache()` |
| `apps/web/src/stores/session.ts:75` | pielgrzym używa tego samego `SessionStore` |
| `apps/web/src/app/appData.ts:29-35,64-73` | demo-admin redirect + `writeQueue.clear()` przy deauth |
| `docs/adr/0032-cordova-android.md` | opisuje współdzielenie sesji jako konsekwencję, ale nie skutek dla cache |

**Pewność:** potwierdzone (kod, wspólny origin).

## Zakres

- [ ] Rozdzielić klucze sesji per aplikacja: np. `ordynariat:web:token`,
      `ordynariat:admin:token`, `ordynariat:web:user`, `ordynariat:admin:user`.
      `SessionStore` powinien przyjmować prefiks/namespace.
- [ ] Rozdzielić cache treści: prefiks `ordynariat:web:cache:*` i
      `ordynariat:admin:cache:*`; `clearCache()` w adminie nie może czyścić
      cache pielgrzyma.
- [ ] Zdecydować, czy panel admina ma mieć własny origin (np. subdomena) —
      jeśli tak, to osobny ADR; jeśli nie, prefiksy są obowiązkowe.
- [ ] Obsłużyć 401 per kontekst: 401 w adminie nie wylogowuje pielgrzyma.
- [ ] Zaktualizować ADR-0032/0034 i testy sesji.
- [ ] Zachować kompatybilność migracji: istniejące tokeny w starym kluczu
      przenieść jednorazowo albo wylogować z komunikatem.

## Poza zakresem

- Współbieżna edycja między urządzeniami — A-15.
- Zdalne wylogowanie wszystkich urządzeń.
- Zmiana mechanizmu OTP.

## Kryteria akceptacji

- [ ] Zalogowanie w panelu admina nie zmienia tokenu aplikacji pielgrzyma.
- [ ] Wylogowanie w panelu nie usuwa sesji pielgrzyma.
- [ ] `clearCache()` w adminie nie usuwa `ordynariat:web:cache:*`.
- [ ] 401 w panelu nie powoduje logoutu pielgrzyma.
- [ ] Oba konteksty mogą być zalogowane jednocześnie; przejście między nimi
      nie gubi stanu.
- [ ] Test jednostkowy: dwie instancje `SessionStore` z różnymi prefiksami
      nie widzą swoich kluczy.
- [ ] Test migracji: stary klucz nie pozostaje „martwy” bez komunikatu.
- [ ] Bramka jakości zielona.

## Plan testów

1. APK: zaloguj pielgrzyma, otwórz `/admin/index.html`, zaloguj admina.
2. Wróć do aplikacji pielgrzyma — sesja nadal aktywna.
3. Wyloguj admina — pielgrzym nadal zalogowany, cache offline nietknięty.
4. Wymuś 401 w adminie — pielgrzym bez zmian.
5. Sprawdź `localStorage` w WebView: dwa zestawy kluczy.

## Ryzyka / uwagi

- Współdzielenie tokenu może być celowe dla demo admina (jedno konto, dwa UI).
  Jeśli tak, trzeba to jawnie udokumentować i nie czyścić cache przy logout.
- Migracja starych kluczy musi być jednorazowa i idempotentna.
- Nie przechowywać tokenu w `sessionStorage` jako „naprawy” — to pogorszy
  sytuację przy zabiciu procesu.
