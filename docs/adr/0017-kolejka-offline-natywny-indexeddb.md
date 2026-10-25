# ADR-0017: Kolejka zapisów offline na natywnym IndexedDB

- **Status:** Zatwierdzony
- **Data:** 2026-10-25
- **Decydenci:** właściciel produktu (pasjonatprogramowania)
- **Dotyczy:** `packages/api-client/src/queue/`
- **Koryguje:** ADR-0005 § 4 (biblioteka `idb`)

## Kontekst

ADR-0005 § 4 wymaga kolejki zapisów offline w IndexedDB ze znacznikiem czasu
i identyfikatorem idempotencji. W punkcie 4 wskazano bibliotekę `idb` jako
warstwę dostępu. Kolejka potrzebuje jednak tylko czterech operacji
(`getAll`, `put`, `delete`, `clear`) na jednym magazynie. Dodanie zależności
`idb` oznacza kolejny pakiet do utrzymania i aktualizacji, a AGENTS.md § 7
wymaga uzasadnienia każdej nowej zależności.

## Decyzja

**Przyjmujemy natywne IndexedDB (`indexedDB.open`) w cienkim wrapperze
w `packages/api-client/src/queue/writeQueue.ts`, bez biblioteki `idb`.**

1. Baza: `ordynariat-cache`, magazyn `queue` z `keyPath: 'id'`.
2. Gdy IndexedDB jest niedostępna (tryb prywatny, brak wsparcia), kolejka
   działa w pamięci do końca sesji — zapis nie ginie w trakcie pracy.
3. `WriteQueueStorage` jest interfejsem, więc testy używają magazynu
   w pamięci, a implementacja IndexedDB jest wymienialna.
4. Klucz idempotencji i `id` powstają raz, przy `enqueue`, i nie zmieniają
   się przy ponowieniach (ADR-0005 § 4).

## Konsekwencje

### Pozytywne

- Brak nowej zależności i brak ryzyka porzucenia biblioteki.
- Pełna kontrola nad transakcjami i obsługą błędów (np. zablokowana baza).
- Testy nie potrzebują polyfilla IndexedDB — magazyn pamięciowy jest
  częścią kontraktu.

### Negatywne / koszty

- Ok. 60 linii kodu obsługi IDB do utrzymania (promise wrapper).
- Brak wygód `idb` (np. typowanych transakcji); przy rozbudowie kolejki
  o wiele magazynów trzeba będzie rozważyć bibliotekę — nowy ADR.

### Neutralne

- Interfejs `WriteQueueStorage` pozwala podmienić implementację bez zmian
  w logice kolejki i UI.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Biblioteka `idb` (ADR-0005 § 4) | Nowa zależność dla czterech operacji; AGENTS.md § 7. |
| `localStorage` | Limit ~5 MB, synchroniczny, brak transakcji — zły dla kolejki i danych osobowych. |
| Cache API Workboxa | To warstwa transportowa HTTP, nie kolejka operacji domenowych (P-03). |

## Powiązane

- `packages/api-client/src/queue/writeQueue.ts`
- `packages/api-client/src/queue/types.ts`
- `apps/web/src/app/queue.ts`
- Testy: `packages/api-client/src/queue/__tests__/writeQueue.test.ts`
