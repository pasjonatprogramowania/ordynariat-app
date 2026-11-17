# ADR-0052: Token kodu QR obecności w osobnej kolekcji

- **Status:** Zatwierdzony
- **Data:** 2026-11-16
- **Decydenci:** zespół backendu (audyt czatu i obecności, 2026-11)
- **Dotyczy:** `chat_attendance_tokens`, `chat_attendance_checks`, `chat_attendance_entries`, migracje `1751007000`/`1751007400`/`1751007500`, hook `chatAttendance.pb.js`

## Kontekst

Sprawdzanie obecności (Z-24) dowodzi skanem kodu QR. Pierwsza wersja trzymała
token w polu `chat_attendance_checks.qr_token`. Audyt 2026-11 pokazał dwie
dziury:

1. **Uczestnik mógł ominąć skan** — `chat_attendance_entries` miało
   `updateRule = user = @request.auth.id`, więc `PATCH` własnego wpisu na
   `status: "present"` działał bez kodu (potwierdzone na żywym stosie:
   `PATCH ... 200`, status `present` u sztabu).
2. **Token wyciekał uczestnikom** — rekord sprawdzenia (z `qr_token`) czytali
   wszyscy uczestnicy pielgrzymki przez surowe API kolekcji
   (potwierdzone: 15 rekordów z widocznym tokenem).

## Decyzja

1. **Zapis tylko serwery.** `chat_attendance_checks` i `chat_attendance_entries`
   mają `createRule/updateRule/deleteRule = null` — klient nie zapisuje tych
   kolekcji w ogóle. Jedyna droga:
   - `POST /api/ordynariat/chat/attendance` (sztab: admin/opiekun + walidacja
     przynależności zapraszanych do pokoju, cap 200 osób, deadline w przyszłości),
   - `POST /api/ordynariat/chat/attendance/{id}/confirm` (uczestnik, wymagany
     kod zgodny z tokenem, porównanie constant-time).
2. **Token w osobnej kolekcji `chat_attendance_tokens`** (check, room,
   created_by, token, created, updated) z regułą odczitu TYLKO dla sztabu
   (twórca sprawdzenia, admin pielgrzymki, opiekun swojej grupy). Uczestnik
   nie czyta tokena ani przez API, ani przez realtime.
3. **Jeden wspólny kod na sprawdzenie** (nie per-user) — kod zawiera losowy
   token 24–30 znaków; wartość zeskanowana musi być dokładnie taka jak token.
4. **Token jest surowy (bez hashowania, bez wygasania)** — świadoma decyzja:
   instancja jest deweloperska, token jest dowodem jednorazowego skanu w
   terenie, a brute-force 24+ losowych znaków jest nierrealny. Hashowanie
   (jak w `deletion_tokens`) pozostawiamy na wariant produkcyjny — wtedy
   confirm musi porównywać hash, a wydruk nadal niesie surowy kod.
5. **Opiekun czyta checks/entries** własnej grupy (lub pokoju ogólnego) —
   `entries.room` (backfill z checka) pozwala regule filtrować jedno-hop
   `room.group` (PocketBase 0.40 nie wspiera multi-hop `check.room.group`
   w regule). Dzięki temu opiekun dostaje też zdarzenia realtime.

## Konsekwencje

### Pozytywne

- Obchodzenie skanu (PATCH/POST/batch/seed) niemożliwe — klient nie ma prawa
  zapisu do żadnej z trzech kolekcji.
- Token nieosiągalny dla uczestnika w żadnej ścieżce (API, realtime, eksport,
  Service Worker — `chat_attendance_tokens` nie jest na liście cache).
- Brak orphanów: przy błędzie zapisu wpisów hook kasuje checka i tokena.

### Negatywne / koszty

- Wspólny kod można sfotografować i przekazać dalej — token chroni przed
  potwierdzeniem bez kodu, nie przed udostępnieniem kodu (produktowo zaakceptowane).
- Regeneracja tokenów w migracji 1751007500 unieważnia kody wydrukowane
  w okresie backfillu `Math.random()` (środowisko deweloperskie).
- Zapis przyrostowy (`entries.room`) wymaga backfillu — rollback migracji
  usuwa pole i reguły opiekuna.

### Neutralne

- `staffAllowed()` dla opiekuna zawężona do własnej pielgrzymki i grupy
  (wcześniej bezwarunkowe `true`) — zgodne z regułami kolekcji.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Hash tokena (jak deletion_tokens) | confirm musiałby hashować kod z kamerę; dodatkowa złożoność bez realnego zysku na instancji deweloperskiej; wariant na produkcję |
| Token per-user | Kod na wydruku byłby per-osobowy — niepraktyczne przy wejściu do kościoła/na zbiórkę |
| CAS atomowe w regułach (`@request.data`) | PocketBase 0.40 odrzuca `@request.data` w regułach zapisu — nie da się |
| `expectedUpdatedAt` na entries | entries zapisuje wyłącznie serwer; wersjonowanie nie ma sensu |

## Powiązane

- Z-24 (sprawdzanie obecności QR), Z-25 (wielu opiekunów), ADR-0048 (czat),
  ADR-0042 (rola opiekuna), ADR-0010 (lokalizacja i bezpieczeństwo danych)
- Testy: `tests/integration/attendance-proof.test.mjs` (obejścia skanu),
  `tests/integration/chat-group-room.test.mjs`, `apps/api/tests/attendance-qr.test.mjs`
- Dokumentacja: `docs/architecture/reguly-dostepu.md`, `docs/architecture/model-danych.md`
