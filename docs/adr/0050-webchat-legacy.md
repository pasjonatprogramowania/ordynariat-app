# ADR-0050: Webchat jako funkcja legacy — zamrożony i możliwy do usunięcia

- **Status:** Zastąpiony przez [ADR-0051](0051-czat-funkcja-testowa.md)
- **Data:** 2026-11-14
- **Decydenci:** właściciel produktu
- **Dotyczy:** [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md), `apps/web` (czat pielgrzyma), `apps/admin` (panel komunikacji), `apps/api/hooks/chat*`, `apps/api/migrations/1751006*`, `packages/ui` (komponenty czatu), `packages/api-client` (chatRepo, realtime), `apps/push-worker` (powiadomienia czatu), `tests/e2e/chat-v2.spec.ts`

## Kontekst

Czat pielgrzymki i panel komunikacji organizatora powstały jako **funkcja testowa**
(ADR-0048, ADR-0049): pokoje pielgrzymki i grup, wiadomości, reakcje, ankiety,
przypięcia, rozmowy 1-na-1 RODO i powiadomienia push. Po weryfikacji w praktyce
funkcja nie jest rozwijana produktowo, a jej utrzymanie kosztuje: osobne kolekcje
w bazie, hooki PocketBase, dwa zestawy widoków, komponenty współdzielone, testy
jednostkowe i stanowe testy E2E.

Właściciel produktu zdecydował: **zamrozić czat jako legacy, pozostawić w repo
i oznaczyć jako możliwy do usunięcia w całości.**

## Decyzja

1. Czat pozostaje w repozytorium i działa bez zmian funkcjonalnych. Nie wyłączamy
   tras, nie usuwamy kolekcji ani danych.
2. **Zakaz rozwoju:** żadnych nowych funkcji czatu, zmian UX, nowych kolekcji, pól
   ani rozszerzania API. Nowe pomysły na komunikację wymagają nowego ADR i zgody
   właściciela produktu.
3. **Dozwolone zmiany** w kodzie czatu wyłącznie gdy są konieczne dla:
   - bezpieczeństwa i RODO (np. wyciek danych, reguły dostępu),
   - przejścia buildów i testów (`lint`, `typecheck`, `build`),
   - zgodności z aktualną wersją PocketBase, Vue, Quasar lub Vite
     (bez zmiany zachowania dla użytkownika).
4. Każdy punkt wejścia czatu ma komentarz
   `LEGACY (ADR-0050): czat testowy — nie rozwijać, możliwy do usunięcia.`
5. Testy czatu utrzymujemy zielone na poziomie jednostkowym i buildów. Niestabilny
   scenariusz E2E czatu **nie blokuje wydania** — jest funkcją testową (zapis
   w tym ADR zastępuje w tym zakresie ogólną bramkę E2E).

## Rozważone alternatywy

1. **Natychmiastowe usunięcie czatu** — odrzucone: funkcja jest testowana w terenie,
   a usunięcie wymaga migracji danych i osobnej decyzji właściciela produktu.
2. **Pozostawienie bez statusu** — odrzucone: brak zapisu prowadzi do powrotu rozwoju
   „przy okazji” i niejasnego kosztu utrzymania.
3. **Ukrycie czatu za flagą funkcji** — odrzucone: dodatkowa konfiguracja bez wartości
   dla funkcji testowej; zamrożenie i oznaczenie w kodzie wystarcza.

## Konsekwencje

**Pozytywne:** jasny status funkcji, koniec nieplanowanego rozwoju, kandydat do
usunięcia bez analizy architektury.

**Negatywne:** w repo pozostaje martwy koszt utrzymania (hooki, migracje, testy,
tłumaczenia, powiadomienia push). Czat nadal musi przechodzić buildy i testy
jednostkowe, więc nie znika z rachunku CI.

**Neutralne:** dane czatu w bazie pozostają; ich usunięcie to osobna decyzja
i osobna migracja (nie w tym ADR).

## Plan usunięcia (checklista na przyszłość)

1. Nowy ADR „Usunięcie czatu” + zgoda właściciela produktu.
2. Migracja PocketBase usuwająca kolekcje `chat_*` (dane demo i produkcyjne).
3. Usunięcie: `apps/api/hooks/chat*.pb.js` i `hooks/lib/chat*.js`,
   `apps/api/migrations/1751006*`, `packages/api-client/src/repositories/chatRepo.ts`
   i `realtime/`, `packages/ui/src/components/chat/`, `packages/ui/src/utils/chat.ts`,
   `apps/web/src/{views/Chat*,stores/chat.ts,features/chat}`, `apps/admin/src/{views/AdminChat*,stores/chat.ts}`,
   powiadomienia czatu w `apps/push-worker`, wpisy nawigacji i klucze i18n.
4. Usunięcie testów czatu (`tests/e2e/chat-v2.spec.ts`, `tests/integration/chat.test.mjs`,
   testy jednostkowe) i dokumentacji wykonawczej (E11, Z-21, specyfikacje).
5. Usunięcie ADR-0048 i ADR-0049 oznaczyć jako „Zastąpiony przez ADR-usunięcie”.

## Powiązane

- [ADR-0048](0048-czat-pielgrzymki.md), [ADR-0049](0049-komunikacja-admin-i-rozszerzenia-czatu.md)
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — RODO i dane osobowe
- [ADR-0014](0014-kontrakt-warstwy-danych.md) — kontrakt warstwy danych
